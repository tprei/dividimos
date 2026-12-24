import type { MoneyV1 } from "@/ledger/domain/facts";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import { balancesOf, participantIndexForViewer } from "@/ledger/domain/group-balances";
import { bumpNet, expenseRows, foldKey, replaceContribution } from "@/ledger/domain/nets";
import { transfersFromBalances } from "@/ledger/domain/transfers";

/** What an edit changed, the most visible part first. */
export type BillChange = "total" | "people" | "payers" | "shares" | "details";

/** The money one version of a bill recorded, as the viewer reads it in a timeline. */
export interface BillMoney {
  totalCents: number;
  /** The total this version replaced. Null when the total stayed the same. */
  previousTotalCents: number | null;
  myShareCents: number;
  myPaidCents: number;
  /** Who paid, as user or guest ids. */
  payerIds: string[];
  /** Null for the first version of a bill. */
  change: BillChange | null;
}

/** What a payment cleared: the debt between the two people, or every debt in the group. */
export type PaymentOutcome = "pair" | "group";

interface BillAmounts {
  shares: Map<string, number>;
  paid: Map<string, number>;
}

function amountsOf(money: MoneyV1): BillAmounts {
  const ids = money.participants.map((participant) => (participant.kind === "user" ? participant.userId : participant.guestId));
  const paid = new Map<string, number>();
  for (const payer of money.payers) bumpNet(paid, ids[payer.participantIndex], payer.amountCents);
  return { shares: new Map(ids.map((id, index) => [id, money.shares[index]])), paid };
}

function sameAmounts(before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>): boolean {
  return before.size === after.size && [...before].every(([id, cents]) => after.get(id) === cents);
}

function changeBetween(before: MoneyV1, after: MoneyV1): BillChange {
  if (before.totalCents !== after.totalCents) return "total";
  const old = amountsOf(before);
  const now = amountsOf(after);
  if (old.shares.size !== now.shares.size || [...old.shares.keys()].some((id) => !now.shares.has(id))) return "people";
  if (!sameAmounts(old.paid, now.paid)) return "payers";
  return sameAmounts(old.shares, now.shares) ? "details" : "shares";
}

/** The money of one bill version, or null when the fold holds none for it. */
export function billMoneyOf(
  state: GroupLedgerState,
  expenseId: string,
  versionNo: number,
  viewerId: string,
): BillMoney | null {
  const valid = state.expenses.get(expenseId)?.versions.filter((version) => version.valid) ?? [];
  const index = valid.findIndex((version) => version.versionNo === versionNo);
  const money = valid[index]?.money ?? null;
  if (money === null) return null;
  const previous = valid[index - 1]?.money ?? null;
  const mine = participantIndexForViewer(state, money, viewerId);
  return {
    totalCents: money.totalCents,
    previousTotalCents: previous !== null && previous.totalCents !== money.totalCents ? previous.totalCents : null,
    myShareCents: money.shares[mine] ?? 0,
    myPaidCents: money.payers.reduce((sum, payer) => (payer.participantIndex === mine ? sum + payer.amountCents : sum), 0),
    payerIds: [...amountsOf(money).paid.keys()],
    change: previous === null ? null : changeBetween(previous, money),
  };
}

type NetRows = ReadonlyMap<string, number>;
type LedgerStep = { seq: number; before: NetRows; after: NetRows; paymentId?: string };

const NO_ROWS: NetRows = new Map();

function ledgerSteps(state: GroupLedgerState): LedgerStep[] {
  const steps: LedgerStep[] = [];
  for (const entry of state.expenses.values()) {
    let before = NO_ROWS;
    for (const { seq, valid, reason, money, lifecycle } of entry.versions) {
      if (!valid && reason !== "unsupported_schema") continue;
      const after = money !== null && lifecycle === "active" ? expenseRows(money) : NO_ROWS;
      steps.push({ seq, before, after });
      before = after;
    }
  }
  for (const payment of state.settlements.values()) {
    if (!payment.valid) continue;
    const rows = new Map([
      [foldKey(payment.fromKind, payment.fromId), payment.amountCents],
      [foldKey("user", payment.toUserId), -payment.amountCents],
    ]);
    steps.push({ seq: payment.seq, before: NO_ROWS, after: rows, paymentId: payment.settlementId });
    if (payment.voidSeq !== null) steps.push({ seq: payment.voidSeq, before: rows, after: NO_ROWS });
  }
  return steps.sort((a, b) => a.seq - b.seq);
}

/** By payment, what each one cleared at the moment it was made. A payment that left a debt behind is absent. */
export function paymentOutcomesOf(state: GroupLedgerState): Map<string, PaymentOutcome> {
  const nets = new Map<string, number>();
  const outcomes = new Map<string, PaymentOutcome>();
  for (const { before, after, paymentId } of ledgerSteps(state)) {
    const payment = paymentId === undefined ? undefined : state.settlements.get(paymentId);
    const owed = payment === undefined ? [] : balancesOf({ ...state, rawNets: nets });
    replaceContribution(nets, before, after);
    if (payment === undefined) continue;
    const balances = balancesOf({ ...state, rawNets: nets });
    if (balances.length === 0) {
      outcomes.set(payment.settlementId, "group");
      continue;
    }
    const claimerId = payment.fromKind === "guest" ? state.guestClaims.get(payment.fromId) : undefined;
    const payerId = claimerId ?? payment.fromId;
    const pair = [payerId, payment.toUserId];
    const owes = transfersFromBalances(balances).some(({ fromId, toId }) => pair.includes(fromId) && pair.includes(toId));
    if (owes) continue;
    const covered = transfersFromBalances(owed).some(({ fromId, toId, amountCents }) =>
      fromId === payerId && toId === payment.toUserId && payment.amountCents === amountCents);
    const settled = pair.some((id) => balances.every(({ participantId }) => participantId !== id));
    if (covered || settled) outcomes.set(payment.settlementId, "pair");
  }
  return outcomes;
}
