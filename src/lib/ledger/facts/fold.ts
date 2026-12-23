import type { BalanceRow, ParticipantKind, SharedSpending, Transfer } from "@/types/ledger";
import { transfersFromBalances } from "@/lib/ledger/transfers";
import type {
  DecryptedExpenseVersion,
  DecryptedFact,
  DecryptedGuestClaim,
  DecryptedSettlement,
  DecryptedSettlementVoid,
  MoneyV1,
} from "./types";
import { contributingRowsOf, foldKey } from "./nets";
import {
  type FactInvalidReason,
  type FactValidation,
  validateExpenseVersion,
  validateGuestClaim,
  validateSettlement,
  validateSettlementVoid,
} from "./validate";

export type MemberFoldStatus = "invited" | "accepted" | "departed";

export type ExpenseVersionRecord = {
  versionNo: number;
  seq: number;
  authorId: string;
  versionHash?: Uint8Array;
  reason: FactInvalidReason | null;
  valid: boolean;
  lifecycle: "active" | "deleted";
};

export type ExpenseCurrentVersion = {
  versionNo: number;
  lifecycle: "active" | "deleted";
  authorId: string;
  createdAt: string;
  money: MoneyV1;
  moneyJson: string;
  participantUserIds: string[];
};

export type ExpenseFoldEntry = {
  creatorId: string | null;
  createdAt: string | null;
  v1AssignmentRoomId: string | null;
  lastVersionNo: number;
  versions: ExpenseVersionRecord[];
  current: ExpenseCurrentVersion | null;
  invalidLatest: boolean;
  unsupported: boolean;
};

export type SettlementFoldEntry = {
  seq: number;
  settlementId: string;
  operationId: string;
  fromKind: "user" | "guest";
  fromId: string;
  toUserId: string;
  authorId: string;
  amountCents: number;
  allowOverpay: boolean;
  createdAt: string;
  valid: boolean;
  reason: FactInvalidReason | null;
  voided: boolean;
  voidSeq: number | null;
  voidedAt: string | null;
  voidedBy: string | null;
};

export type GroupLedgerState = {
  groupId: string;
  lastSeq: number;
  members: Map<string, MemberFoldStatus>;
  departedUserIds: Set<string>;
  expenses: Map<string, ExpenseFoldEntry>;
  settlements: Map<string, SettlementFoldEntry>;
  voidVerdicts: Map<number, FactValidation>;
  guestOwners: Map<string, string>;
  guestClaims: Map<string, string>;
  guestLabels: Map<string, string>;
  rawNets: Map<string, number>;
};

export function emptyGroupLedgerState(groupId: string): GroupLedgerState {
  return {
    groupId,
    lastSeq: 0,
    members: new Map(),
    departedUserIds: new Set(),
    expenses: new Map(),
    settlements: new Map(),
    voidVerdicts: new Map(),
    guestOwners: new Map(),
    guestClaims: new Map(),
    guestLabels: new Map(),
    rawNets: new Map(),
  };
}

function bumpRawNet(nets: Map<string, number>, key: string, delta: number): void {
  const updated = (nets.get(key) ?? 0) + delta;
  if (updated === 0) nets.delete(key);
  else nets.set(key, updated);
}

function replaceContribution(
  nets: Map<string, number>,
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, number>,
): void {
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const delta = (after.get(key) ?? 0) - (before.get(key) ?? 0);
    if (delta !== 0) bumpRawNet(nets, key, delta);
  }
}

function nextExpenseEntry(
  entry: ExpenseFoldEntry | undefined,
  fact: DecryptedExpenseVersion,
  verdict: FactValidation,
): ExpenseFoldEntry {
  const base: ExpenseFoldEntry = entry ?? {
    creatorId: null,
    createdAt: null,
    v1AssignmentRoomId: null,
    lastVersionNo: 0,
    versions: [],
    current: null,
    invalidLatest: false,
    unsupported: false,
  };
  const next: ExpenseFoldEntry = {
    ...base,
    lastVersionNo: fact.versionNo === base.lastVersionNo + 1 ? fact.versionNo : base.lastVersionNo,
    versions: [...base.versions, {
      versionNo: fact.versionNo, seq: fact.seq, valid: verdict.ok,
      reason: verdict.ok ? null : verdict.reason, lifecycle: fact.lifecycle,
      authorId: fact.authorId, versionHash: fact.versionHash,
    }],
  };
  if (!verdict.ok) {
    next.invalidLatest = verdict.reason !== "unsupported_schema";
    next.unsupported = verdict.reason === "unsupported_schema";
    return next;
  }
  if (fact.money === null || fact.moneyJson === null) return next;
  if (fact.versionNo === 1) {
    next.creatorId = fact.authorId;
    next.createdAt = fact.createdAt;
    next.v1AssignmentRoomId = fact.money.assignmentRoomId;
  }
  next.current = {
    versionNo: fact.versionNo,
    lifecycle: fact.lifecycle,
    authorId: fact.authorId,
    createdAt: fact.createdAt,
    money: fact.money,
    moneyJson: fact.moneyJson,
    participantUserIds: [...fact.participantUserIds].sort(),
  };
  next.invalidLatest = false;
  next.unsupported = false;
  return next;
}

function applyExpenseVersion(state: GroupLedgerState, fact: DecryptedExpenseVersion): void {
  const entry = state.expenses.get(fact.expenseId);
  const verdict = validateExpenseVersion(state, fact);
  const next = nextExpenseEntry(entry, fact, verdict);
  state.expenses.set(fact.expenseId, next);
  if (verdict.ok && fact.money !== null) {
    for (const participant of fact.money.participants) {
      if (participant.kind !== "guest") continue;
      if (!state.guestOwners.has(participant.guestId)) {
        state.guestOwners.set(participant.guestId, fact.expenseId);
      }
      state.guestLabels.set(participant.guestId, participant.displayName);
    }
  }
  replaceContribution(
    state.rawNets,
    entry === undefined ? new Map() : contributingRowsOf(entry),
    contributingRowsOf(next),
  );
}

function applySettlement(state: GroupLedgerState, fact: DecryptedSettlement): void {
  const verdict = validateSettlement(state, fact);
  if (state.settlements.has(fact.settlementId)) return;
  const amountCents = fact.money?.amountCents ?? 0;
  state.settlements.set(fact.settlementId, {
    seq: fact.seq,
    settlementId: fact.settlementId,
    operationId: fact.operationId,
    fromKind: fact.fromKind,
    fromId: fact.fromId,
    toUserId: fact.toUserId,
    authorId: fact.authorId,
    amountCents,
    allowOverpay: fact.money?.allowOverpay ?? false,
    createdAt: fact.createdAt,
    valid: verdict.ok,
    reason: verdict.ok ? null : verdict.reason,
    voided: false,
    voidSeq: null,
    voidedAt: null,
    voidedBy: null,
  });
  if (!verdict.ok) return;
  bumpRawNet(state.rawNets, foldKey(fact.fromKind, fact.fromId), amountCents);
  bumpRawNet(state.rawNets, foldKey("user", fact.toUserId), -amountCents);
}

function applySettlementVoid(state: GroupLedgerState, fact: DecryptedSettlementVoid): void {
  const verdict = validateSettlementVoid(state, fact);
  state.voidVerdicts.set(fact.seq, verdict);
  if (!verdict.ok) return;
  const settlement = state.settlements.get(fact.settlementId);
  if (settlement === undefined) return;
  state.settlements.set(fact.settlementId, {
    ...settlement, voided: true, voidSeq: fact.seq, voidedAt: fact.createdAt, voidedBy: fact.authorId,
  });
  bumpRawNet(state.rawNets, foldKey(settlement.fromKind, settlement.fromId), -settlement.amountCents);
  bumpRawNet(state.rawNets, foldKey("user", settlement.toUserId), settlement.amountCents);
}

function applyGuestClaim(state: GroupLedgerState, fact: DecryptedGuestClaim): void {
  if (validateGuestClaim(state, fact).ok) state.guestClaims.set(fact.guestId, fact.userId);
}

function cloneState(state: GroupLedgerState, lastSeq: number): GroupLedgerState {
  return {
    groupId: state.groupId,
    lastSeq,
    members: new Map(state.members),
    departedUserIds: new Set(state.departedUserIds),
    expenses: new Map(state.expenses),
    settlements: new Map(state.settlements),
    voidVerdicts: new Map(state.voidVerdicts),
    guestOwners: new Map(state.guestOwners),
    guestClaims: new Map(state.guestClaims),
    guestLabels: new Map(state.guestLabels),
    rawNets: new Map(state.rawNets),
  };
}

function applyFactInto(state: GroupLedgerState, fact: DecryptedFact): void {
  if (fact.groupId !== state.groupId) return;
  switch (fact.kind) {
    case "expense_version":
      applyExpenseVersion(state, fact);
      break;
    case "settlement":
      applySettlement(state, fact);
      break;
    case "settlement_void":
      applySettlementVoid(state, fact);
      break;
    case "membership":
      state.members.set(fact.userId, fact.change);
      if (fact.change === "departed") state.departedUserIds.add(fact.userId);
      break;
    case "guest_claim":
      applyGuestClaim(state, fact);
      break;
  }
}

/**
 * Fold one fact in `seq` order. A seq that does not advance is a programming
 * error in the sync layer, which owns pagination and retries. A fact for
 * another group only advances the seq.
 */
export function applyFact(state: GroupLedgerState, fact: DecryptedFact): GroupLedgerState {
  if (!Number.isSafeInteger(fact.seq) || fact.seq <= state.lastSeq) {
    throw new RangeError(`fact seq ${fact.seq} does not advance folded seq ${state.lastSeq}`);
  }
  const next = cloneState(state, fact.seq);
  applyFactInto(next, fact);
  return next;
}

/** Fold a page of seq-ascending facts with one state clone instead of one per fact. */
export function applyFacts(state: GroupLedgerState, facts: readonly DecryptedFact[]): GroupLedgerState {
  if (facts.length === 0) return state;
  for (let index = 0; index < facts.length; index++) {
    const seq = facts[index].seq;
    if (!Number.isSafeInteger(seq) || seq <= (index === 0 ? state.lastSeq : facts[index - 1].seq)) {
      throw new RangeError(`fact seq ${seq} does not advance the folded seq`);
    }
  }
  const next = cloneState(state, facts[facts.length - 1].seq);
  for (const fact of facts) applyFactInto(next, fact);
  return next;
}

export function foldGroupLedger(groupId: string, facts: readonly DecryptedFact[]): GroupLedgerState {
  return applyFacts(emptyGroupLedgerState(groupId), facts);
}

function activeCurrentOf(entry: ExpenseFoldEntry): ExpenseCurrentVersion | null {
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

function compareParticipantRows(
  a: { kind: ParticipantKind; participantId: string },
  b: { kind: ParticipantKind; participantId: string },
): number {
  if (a.kind !== b.kind) return a.kind === "user" ? -1 : 1;
  if (a.participantId < b.participantId) return -1;
  if (a.participantId > b.participantId) return 1;
  return 0;
}

function settlementFromAttribution(
  state: GroupLedgerState,
  settlement: SettlementFoldEntry,
): { kind: ParticipantKind; participantId: string } {
  if (settlement.fromKind === "user") return { kind: "user", participantId: settlement.fromId };
  const claimerId = state.guestClaims.get(settlement.fromId);
  return claimerId === undefined
    ? { kind: "guest", participantId: settlement.fromId }
    : { kind: "user", participantId: claimerId };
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

/** The minimized transfer set a client derives from the balances. */
export function transfersOf(state: GroupLedgerState): Transfer[] {
  return transfersFromBalances(balancesOf(state));
}

/** Zero for a user without a nonzero balance; `balancesOf` drops those rows. */
export function userNetCents(balances: readonly BalanceRow[], userId: string): number {
  return balances.find((row) => row.kind === "user" && row.participantId === userId)?.netCents ?? 0;
}

interface PairNet {
  leftId: string;
  rightId: string;
  net: number;
}

/**
 * Pair-level debts with `model.ts` semantics: each active valid expense is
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
    const from = settlementFromAttribution(state, settlement);
    kindById.set(from.participantId, from.kind);
    kindById.set(settlement.toUserId, "user");
    addPair(settlement.toUserId, from.participantId, settlement.amountCents);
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

function participantIndexForViewer(
  state: GroupLedgerState,
  money: MoneyV1,
  viewerId: string,
): number {
  const direct = money.participants.findIndex(
    (participant) => participant.kind === "user" && participant.userId === viewerId,
  );
  if (direct >= 0) return direct;
  return money.participants.findIndex(
    (participant) => participant.kind === "guest" && state.guestClaims.get(participant.guestId) === viewerId,
  );
}

export function expenseShareOf(
  state: GroupLedgerState,
  expenseId: string,
  viewerId: string,
): { myShareCents: number; myPaidCents: number } {
  const entry = state.expenses.get(expenseId);
  const current = entry === undefined ? null : activeCurrentOf(entry);
  if (current === null) return { myShareCents: 0, myPaidCents: 0 };
  const index = participantIndexForViewer(state, current.money, viewerId);
  if (index < 0) return { myShareCents: 0, myPaidCents: 0 };
  let myPaidCents = 0;
  for (const payer of current.money.payers) {
    if (payer.participantIndex === index) myPaidCents += payer.amountCents;
  }
  return { myShareCents: current.money.shares[index] ?? 0, myPaidCents };
}

export type GroupSpendingFoldRow =
  | { kind: "user"; participantId: string; shareCents: number; paidCents: number }
  | { kind: "guest"; participantId: string; displayName: string; shareCents: number; paidCents: number };

export type GroupSpendingFold = {
  totalCents: number;
  expenseCount: number;
  participants: GroupSpendingFoldRow[];
};

/**
 * Share totals over active valid expenses, shaped like the overview spending
 * read: every accepted member gets a row (zeros included), claimed guests
 * count toward their claimer, rows order `(kind, participantId)`. User
 * profiles stay presentation data; the fold only knows ids and names.
 */
export function groupSpendingOf(state: GroupLedgerState): GroupSpendingFold {
  const rows = new Map<string, GroupSpendingFoldRow>();
  const addShare = (
    kind: ParticipantKind,
    participantId: string,
    shareCents: number,
    paidCents: number,
    displayName?: string,
  ): void => {
    const key = foldKey(kind, participantId);
    const row = rows.get(key);
    if (row === undefined) {
      rows.set(
        key,
        kind === "guest"
          ? { kind, participantId, displayName: displayName ?? "", shareCents, paidCents }
          : { kind, participantId, shareCents, paidCents },
      );
      return;
    }
    row.shareCents += shareCents;
    row.paidCents += paidCents;
    if (kind === "guest" && displayName !== undefined) {
      (row as Extract<GroupSpendingFoldRow, { kind: "guest" }>).displayName = displayName;
    }
  };

  let totalCents = 0;
  let expenseCount = 0;
  for (const entry of state.expenses.values()) {
    const current = activeCurrentOf(entry);
    if (current === null) continue;
    totalCents += current.money.totalCents;
    expenseCount += 1;
    current.money.participants.forEach((participant, index) => {
      const shareCents = current.money.shares[index] ?? 0;
      const paidCents = current.money.payers.reduce((sum, payer) => sum + (payer.participantIndex === index ? payer.amountCents : 0), 0);
      if (participant.kind === "user") {
        addShare("user", participant.userId, shareCents, paidCents);
        return;
      }
      const claimerId = state.guestClaims.get(participant.guestId);
      if (claimerId === undefined) {
        addShare("guest", participant.guestId, shareCents, paidCents, participant.displayName);
      } else {
        addShare("user", claimerId, shareCents, paidCents);
      }
    });
  }
  for (const [userId, status] of state.members) {
    if (status !== "accepted") continue;
    addShare("user", userId, 0, 0);
  }

  return {
    totalCents,
    expenseCount,
    participants: Array.from(rows.values()).sort(compareParticipantRows),
  };
}

export function sharedSpendingBetween(
  state: GroupLedgerState,
  viewerId: string,
  otherUserId: string,
): SharedSpending {
  let expenseCount = 0;
  let totalCents = 0;
  let myShareCents = 0;
  let theirShareCents = 0;
  for (const entry of state.expenses.values()) {
    const current = activeCurrentOf(entry);
    if (current === null) continue;
    const mine = participantIndexForViewer(state, current.money, viewerId);
    const theirs = participantIndexForViewer(state, current.money, otherUserId);
    if (mine < 0 || theirs < 0) continue;
    expenseCount += 1;
    totalCents += current.money.totalCents;
    myShareCents += current.money.shares[mine] ?? 0;
    theirShareCents += current.money.shares[theirs] ?? 0;
  }
  return { expenseCount, totalCents, myShareCents, theirShareCents };
}
