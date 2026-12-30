import type { BalanceRow, ParticipantKind, Transfer } from "@/ledger/domain/balances";
import type { MoneyV1 } from "@/ledger/domain/facts";
import type {
  ExpenseFoldEntry,
  ExpenseCurrentVersion,
  GroupLedgerState,
  SettlementFoldEntry,
} from "@/ledger/domain/fold";
import { foldKey } from "@/ledger/domain/nets";
import { transfersFromBalances } from "@/ledger/domain/transfers";

export function activeCurrentOf(entry: ExpenseFoldEntry): ExpenseCurrentVersion | null {
  if (entry.unsupported) return null;
  return entry.current !== null && entry.current.lifecycle === "active" ? entry.current : null;
}

function attributedBalances(state: GroupLedgerState, money: MoneyV1): BalanceRow[] {
  const paid = new Array<number>(money.participants.length).fill(0);
  for (const payer of money.payers) paid[payer.participantIndex] += payer.amountCents;
  const rows = new Map<string, BalanceRow>();
  money.participants.forEach((participant, index) => {
    const delta = paid[index] - money.shares[index];
    const claimerId = participant.kind === "guest" ? state.guestClaims.get(participant.guestId) : undefined;
    const kind: ParticipantKind = claimerId === undefined ? participant.kind : "user";
    const participantId =
      claimerId ?? (participant.kind === "user" ? participant.userId : participant.guestId);
    const key = foldKey(kind, participantId);
    const row = rows.get(key) ?? { kind, participantId, netCents: 0 };
    row.netCents += delta;
    rows.set(key, row);
  });
  return Array.from(rows.values()).filter((row) => row.netCents !== 0);
}

export function compareParticipantRows(
  a: { kind: ParticipantKind; participantId: string },
  b: { kind: ParticipantKind; participantId: string },
): number {
  if (a.kind !== b.kind) return a.kind === "user" ? -1 : 1;
  if (a.participantId < b.participantId) return -1;
  if (a.participantId > b.participantId) return 1;
  return 0;
}

export function countedPayerOf(
  state: GroupLedgerState,
  settlement: SettlementFoldEntry,
): { fromKind: ParticipantKind; fromId: string } {
  const claimerId = settlement.fromKind === "guest" ? state.guestClaims.get(settlement.fromId) : undefined;
  return claimerId === undefined
    ? { fromKind: settlement.fromKind, fromId: settlement.fromId }
    : { fromKind: "user", fromId: claimerId };
}

/** Who to show as paying: a claimed guest is the claimer, unless the claimer is also who received. */
export function payerOf(
  state: GroupLedgerState,
  settlement: SettlementFoldEntry,
): { fromKind: ParticipantKind; fromId: string } {
  const counted = countedPayerOf(state, settlement);
  return counted.fromId === settlement.toUserId
    ? { fromKind: settlement.fromKind, fromId: settlement.fromId }
    : counted;
}

/**
 * Signed net per participant, zeros dropped, ordered `(kind, participantId)`
 * with users first like the SQL enum. Claimed guests merge into the claimer.
 * These are the same nets the validators read.
 */
export function balancesOf(state: GroupLedgerState): BalanceRow[] {
  const rows = new Map<string, BalanceRow>();
  for (const [key, net] of state.rawNets) {
    const rawKind: ParticipantKind = key.startsWith("guest:") ? "guest" : "user";
    const rawId = key.slice(key.indexOf(":") + 1);
    const claimerId = rawKind === "guest" ? state.guestClaims.get(rawId) : undefined;
    const kind: ParticipantKind = claimerId === undefined ? rawKind : "user";
    const participantId = claimerId ?? rawId;
    const merged = foldKey(kind, participantId);
    const row = rows.get(merged) ?? { kind, participantId, netCents: 0 };
    row.netCents += net;
    rows.set(merged, row);
  }
  return Array.from(rows.values())
    .filter((row) => row.netCents !== 0)
    .sort(compareParticipantRows);
}

/** What each active expense adds to the balances, by expense id. */
export function expenseBalancesOf(state: GroupLedgerState): Record<string, BalanceRow[]> {
  const rows: Record<string, BalanceRow[]> = {};
  for (const [expenseId, entry] of state.expenses) {
    const current = activeCurrentOf(entry);
    if (current !== null) rows[expenseId] = attributedBalances(state, current.money);
  }
  return rows;
}

/** The minimized transfer set a client derives from the balances. */
export function transfersOf(state: GroupLedgerState): Transfer[] {
  return transfersFromBalances(balancesOf(state));
}

/** Zero for a user without a nonzero balance; `balancesOf` drops those rows. */
export function userNetCents(balances: readonly BalanceRow[], userId: string): number {
  return balances.find((row) => row.kind === "user" && row.participantId === userId)?.netCents ?? 0;
}

/** What a guest still has to pay in the group. */
export function guestOwedCents(balances: readonly BalanceRow[], guestId: string): number {
  const row = balances.find(({ kind, participantId }) => kind === "guest" && participantId === guestId);
  return Math.max(0, -(row?.netCents ?? 0));
}

interface PairNet {
  leftId: string;
  rightId: string;
  net: number;
}

/**
 * Pair-level debts: each active valid expense is
 * minimized on its own, then every unordered pair is netted across expenses
 * and confirmed non-voided settlements. A positive net means the
 * lexicographically smaller id owes the larger one.
 */
export function pairwiseEdgesOf(state: GroupLedgerState): Transfer[] {
  const pairs = new Map<string, PairNet>();
  const kindById = new Map<string, ParticipantKind>();
  const addPair = (fromId: string, toId: string, amountCents: number): void => {
    const leftFirst = fromId < toId;
    const leftId = leftFirst ? fromId : toId;
    const rightId = leftFirst ? toId : fromId;
    const key = `${leftId}|${rightId}`;
    const pair = pairs.get(key) ?? { leftId, rightId, net: 0 };
    pair.net += leftFirst ? amountCents : -amountCents;
    pairs.set(key, pair);
  };

  for (const entry of state.expenses.values()) {
    const current = activeCurrentOf(entry);
    if (current === null) continue;
    const within = attributedBalances(state, current.money);
    for (const row of within) kindById.set(row.participantId, row.kind);
    for (const edge of transfersFromBalances(within)) {
      addPair(edge.fromId, edge.toId, edge.amountCents);
    }
  }
  for (const settlement of state.settlements.values()) {
    if (!settlement.valid || settlement.voided) continue;
    const { fromKind, fromId } = countedPayerOf(state, settlement);
    kindById.set(fromId, fromKind);
    kindById.set(settlement.toUserId, "user");
    addPair(settlement.toUserId, fromId, settlement.amountCents);
  }

  return Array.from(pairs.values())
    .filter((pair) => pair.net !== 0)
    .map((pair): Transfer => ({
      fromKind: kindById.get(pair.net > 0 ? pair.leftId : pair.rightId) ?? "user",
      fromId: pair.net > 0 ? pair.leftId : pair.rightId,
      toId: pair.net > 0 ? pair.rightId : pair.leftId,
      amountCents: Math.abs(pair.net),
    }))
    .sort((a, b) => (a.fromId === b.fromId ? (a.toId < b.toId ? -1 : 1) : a.fromId < b.fromId ? -1 : 1));
}

export function partOf(
  state: GroupLedgerState,
  money: MoneyV1,
  userId: string,
): { shareCents: number; paidCents: number } | null {
  let part: { shareCents: number; paidCents: number } | null = null;
  money.participants.forEach((participant, index) => {
    const ownerId = participant.kind === "user" ? participant.userId : state.guestClaims.get(participant.guestId);
    if (ownerId !== userId) return;
    part ??= { shareCents: 0, paidCents: 0 };
    part.shareCents += money.shares[index] ?? 0;
    for (const payer of money.payers) {
      if (payer.participantIndex === index) part.paidCents += payer.amountCents;
    }
  });
  return part;
}

export function expenseShareOf(
  state: GroupLedgerState,
  expenseId: string,
  viewerId: string,
): { myShareCents: number; myPaidCents: number } {
  const entry = state.expenses.get(expenseId);
  const current = entry === undefined ? null : activeCurrentOf(entry);
  const mine = current === null ? null : partOf(state, current.money, viewerId);
  return { myShareCents: mine?.shareCents ?? 0, myPaidCents: mine?.paidCents ?? 0 };
}
