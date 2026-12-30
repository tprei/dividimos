import type { ExpensePayload } from "@/ledger/domain/expense-record";
import type { BalanceRow, ParticipantKind } from "@/ledger/domain/balances";
import type {
  DecryptedExpenseVersion,
  DecryptedFact,
  DecryptedGuestClaim,
  DecryptedSettlement,
  DecryptedSettlementVoid,
  MoneyV1,
} from "@/ledger/domain/facts";
import { applyExpenseDelta } from "./apply";

type MemberStatus = "invited" | "accepted" | "departed";

export interface ReferenceExpense {
  creatorId: string | null;
  assignmentRoomId: string | null;
  lastVersionNo: number;
  current: {
    lifecycle: "active" | "deleted";
    money: MoneyV1;
    moneyJson: string;
    participantUserIds: string[];
  } | null;
  unsupported: boolean;
}

export interface ReferenceSettlement {
  fromKind: "user" | "guest";
  fromId: string;
  toUserId: string;
  amountCents: number;
  valid: boolean;
  voided: boolean;
}

export interface ReferenceLedger {
  groupId: string;
  members: Map<string, MemberStatus>;
  departedUserIds: Set<string>;
  expenses: Map<string, ReferenceExpense>;
  settlements: Map<string, ReferenceSettlement>;
  guestClaims: Map<string, string>;
  balances: BalanceRow[];
}

function payloadOf(money: MoneyV1): ExpensePayload {
  return {
    items: [],
    participants: money.participants.map((participant) =>
      participant.kind === "user"
        ? { kind: "user", userId: participant.userId }
        : { kind: "guest", guestId: participant.guestId, displayName: participant.displayName },
    ),
    shares: [...money.shares],
    payers: money.payers.map((payer) => ({
      participantIndex: payer.participantIndex,
      amountCents: payer.amountCents,
    })),
    itemAssignments: null,
  };
}

function expenseRowsOf(money: MoneyV1): BalanceRow[] {
  return applyExpenseDelta([], payloadOf(money), 1);
}

function contributionOf(entry: ReferenceExpense | undefined): MoneyV1 | null {
  if (entry === undefined || entry.unsupported || entry.current === null || entry.current.lifecycle !== "active") {
    return null;
  }
  return entry.current.money;
}

function displayedUserNet(ledger: ReferenceLedger, userId: string): number {
  let net = ledger.balances.find((row) => row.kind === "user" && row.participantId === userId)?.netCents ?? 0;
  for (const [guestId, claimerId] of ledger.guestClaims) {
    if (claimerId !== userId) continue;
    net += ledger.balances.find((row) => row.kind === "guest" && row.participantId === guestId)?.netCents ?? 0;
  }
  return net;
}

function guestNet(ledger: ReferenceLedger, guestId: string): number {
  return ledger.balances.find((row) => row.kind === "guest" && row.participantId === guestId)?.netCents ?? 0;
}

function isFormerMember(ledger: ReferenceLedger, userId: string): boolean {
  const status = ledger.members.get(userId);
  if (status === "accepted") return false;
  return status === undefined || ledger.departedUserIds.has(userId);
}

function sameIdSet(declared: readonly string[], actual: readonly string[]): boolean {
  if (declared.length !== actual.length) return false;
  const left = [...declared].sort();
  const right = [...actual].sort();
  return left.every((id, index) => id === right[index]);
}

function departedNetWouldMove(
  ledger: ReferenceLedger,
  before: readonly BalanceRow[],
  after: readonly BalanceRow[],
): boolean {
  const deltas = new Map<string, number>();
  const add = (row: BalanceRow, sign: 1 | -1): void => {
    const key = `${row.kind}:${row.participantId}`;
    deltas.set(key, (deltas.get(key) ?? 0) + sign * row.netCents);
  };
  for (const row of before) add(row, -1);
  for (const row of after) add(row, 1);
  const byOwner = new Map<string, number>();
  for (const [key, delta] of deltas) {
    if (delta === 0) continue;
    const separator = key.indexOf(":");
    const kind = key.slice(0, separator);
    const id = key.slice(separator + 1);
    const owner = kind === "user" ? id : (ledger.guestClaims.get(id) ?? null);
    if (owner === null) continue;
    byOwner.set(owner, (byOwner.get(owner) ?? 0) + delta);
  }
  for (const [userId, delta] of byOwner) {
    if (!isFormerMember(ledger, userId)) continue;
    if (displayedUserNet(ledger, userId) + delta !== 0) return true;
  }
  return false;
}

/** Written apart from the app's rule: replays the balances without the old version and with the new one. */
function guestWouldReceive(ledger: ReferenceLedger, before: readonly BalanceRow[], after: readonly BalanceRow[]): boolean {
  const changed = applyRows(applyRows(ledger.balances, before, -1), after, 1);
  return changed.some(
    (row) =>
      row.kind === "guest" &&
      !ledger.guestClaims.has(row.participantId) &&
      row.netCents > Math.max(0, guestNet(ledger, row.participantId)),
  );
}

/** Reads a bill as if whoever claimed a guest had been listed by account from the start. */
export function peopleOn(ledger: ReferenceLedger, money: MoneyV1 | undefined): string[] {
  const ids: string[] = [];
  for (const participant of money?.participants ?? []) {
    const userId = participant.kind === "guest" ? ledger.guestClaims.get(participant.guestId) : participant.userId;
    if (userId) ids.push(userId);
  }
  return ids;
}

export function activeBillsOf(ledger: ReferenceLedger, guestId: string): MoneyV1[] {
  const bills: MoneyV1[] = [];
  for (const { current } of ledger.expenses.values()) {
    if (current === null || current.lifecycle === "deleted") continue;
    if (current.money.participants.some((p) => p.kind === "guest" && p.guestId === guestId)) bills.push(current.money);
  }
  return bills;
}

function expenseVerdict(
  ledger: ReferenceLedger,
  fact: DecryptedExpenseVersion,
): "ok" | "unsupported_schema" | "invalid" {
  if (!fact.signatureValid) return "invalid";
  if (fact.schemaVersion !== 1) return "unsupported_schema";
  const money = fact.money;
  if (money === null || fact.moneyJson === null) return "invalid";
  const userIds = money.participants.flatMap((participant) =>
    participant.kind === "user" ? [participant.userId] : [],
  );
  if (!sameIdSet(fact.participantUserIds, userIds)) return "invalid";
  const guestIds = money.participants
    .flatMap((participant) => (participant.kind === "guest" ? [participant.guestId] : []))
    .sort();
  if (fact.guestIds.length !== guestIds.length || guestIds.some((id, index) => id !== fact.guestIds[index])) {
    return "invalid";
  }

  const entry = ledger.expenses.get(fact.expenseId);
  if (fact.versionNo !== (entry?.lastVersionNo ?? 0) + 1) return "invalid";
  if (ledger.members.get(fact.authorId) !== "accepted") return "invalid";
  if (fact.versionNo === 1) {
    if (fact.lifecycle !== "active") return "invalid";
    if (!userIds.includes(fact.authorId)) return "invalid";
  } else if (entry === undefined || entry.creatorId === null || entry.current === null) {
    return "invalid";
  }

  const current = entry?.current ?? null;
  const onItBefore = peopleOn(ledger, current?.money);
  for (const userId of userIds) {
    if (onItBefore.includes(userId)) continue;
    const status = ledger.members.get(userId);
    if (status !== "accepted" && status !== "invited") return "invalid";
  }
  for (const guestId of guestIds) {
    if (ledger.members.has(guestId)) return "invalid";
    const wasThere = current?.money.participants.some((p) => p.kind === "guest" && p.guestId === guestId) ?? false;
    if (ledger.guestClaims.has(guestId) && !wasThere) return "invalid";
  }
  const people = peopleOn(ledger, money);
  if (people.some((userId, index) => people.indexOf(userId) !== index)) return "invalid";

  if (entry !== undefined && current !== null) {
    const isCreator = entry.creatorId === fact.authorId;
    if (!isCreator && !onItBefore.includes(fact.authorId)) return "invalid";
    if (money.assignmentRoomId !== entry.assignmentRoomId) return "invalid";
    if (entry.assignmentRoomId !== null && !isCreator) return "invalid";
    if (current.lifecycle === "deleted") {
      if (fact.lifecycle === "deleted") return "invalid";
      if (fact.moneyJson !== current.moneyJson) return "invalid";
      if (people.some((userId) => ledger.members.get(userId) !== "accepted")) return "invalid";
    } else if (fact.lifecycle === "deleted" && fact.moneyJson !== current.moneyJson) {
      return "invalid";
    }
  }

  const contributed = contributionOf(entry);
  const before = contributed === null ? [] : expenseRowsOf(contributed);
  const after = fact.lifecycle === "active" ? expenseRowsOf(money) : [];
  if (departedNetWouldMove(ledger, before, after)) return "invalid";
  if (guestWouldReceive(ledger, before, after)) return "invalid";
  return "ok";
}

function applyExpenseVersion(ledger: ReferenceLedger, fact: DecryptedExpenseVersion): void {
  const verdict = expenseVerdict(ledger, fact);
  const base: ReferenceExpense = ledger.expenses.get(fact.expenseId) ?? {
    creatorId: null,
    assignmentRoomId: null,
    lastVersionNo: 0,
    current: null,
    unsupported: false,
  };
  const next: ReferenceExpense = {
    ...base,
    lastVersionNo: fact.versionNo === base.lastVersionNo + 1 ? fact.versionNo : base.lastVersionNo,
  };
  if (verdict === "ok" && fact.money !== null && fact.moneyJson !== null) {
    if (fact.versionNo === 1) {
      next.creatorId = fact.authorId;
      next.assignmentRoomId = fact.money.assignmentRoomId;
    }
    next.current = {
      lifecycle: fact.lifecycle,
      money: fact.money,
      moneyJson: fact.moneyJson,
      participantUserIds: [...fact.participantUserIds].sort(),
    };
    next.unsupported = false;
  } else {
    next.unsupported = verdict === "unsupported_schema";
  }
  ledger.expenses.set(fact.expenseId, next);

  const before = contributionOf(base);
  const after = contributionOf(next);
  if (before !== null) ledger.balances = applyExpenseDelta(ledger.balances, payloadOf(before), -1);
  if (after !== null) ledger.balances = applyExpenseDelta(ledger.balances, payloadOf(after), 1);
}

function settlementRows(settlement: ReferenceSettlement): BalanceRow[] {
  return [
    { kind: settlement.fromKind, participantId: settlement.fromId, netCents: settlement.amountCents },
    { kind: "user", participantId: settlement.toUserId, netCents: -settlement.amountCents },
  ];
}

function applyRows(balances: readonly BalanceRow[], rows: readonly BalanceRow[], sign: 1 | -1): BalanceRow[] {
  const merged = new Map<string, BalanceRow>();
  for (const row of balances) merged.set(`${row.kind}:${row.participantId}`, { ...row });
  for (const row of rows) {
    const key = `${row.kind}:${row.participantId}`;
    const existing = merged.get(key);
    if (existing === undefined) {
      merged.set(key, { kind: row.kind, participantId: row.participantId, netCents: sign * row.netCents });
    } else {
      existing.netCents += sign * row.netCents;
    }
  }
  return Array.from(merged.values()).filter((row) => row.netCents !== 0);
}

function settlementAccepted(ledger: ReferenceLedger, fact: DecryptedSettlement): boolean {
  if (ledger.settlements.has(fact.settlementId)) return false;
  if (!fact.signatureValid) return false;
  if (fact.schemaVersion !== 1) return false;
  const money = fact.money;
  if (money === null) return false;
  if (fact.allowOverpay !== money.allowOverpay) return false;
  if (fact.fromKind === "user" && fact.fromId === fact.toUserId) return false;
  if (fact.fromKind === "user") {
    if (fact.authorId !== fact.fromId && fact.authorId !== fact.toUserId) return false;
    if (ledger.members.get(fact.fromId) !== "accepted") return false;
  } else {
    if (fact.authorId !== fact.toUserId) return false;
    if (ledger.guestClaims.has(fact.fromId)) return false;
    if (activeBillsOf(ledger, fact.fromId).length === 0) return false;
    if (guestNet(ledger, fact.fromId) + money.amountCents > 0) return false;
  }
  if (ledger.members.get(fact.toUserId) !== "accepted") return false;
  if (!money.allowOverpay) {
    const debtorNet = fact.fromKind === "user" ? displayedUserNet(ledger, fact.fromId) : guestNet(ledger, fact.fromId);
    const creditorNet = displayedUserNet(ledger, fact.toUserId);
    if (debtorNet >= 0 || creditorNet <= 0) return false;
    if (money.amountCents > Math.min(-debtorNet, creditorNet)) return false;
  }
  return true;
}

function applySettlement(ledger: ReferenceLedger, fact: DecryptedSettlement): void {
  const ok = settlementAccepted(ledger, fact);
  if (ledger.settlements.has(fact.settlementId)) return;
  const settlement: ReferenceSettlement = {
    fromKind: fact.fromKind,
    fromId: fact.fromId,
    toUserId: fact.toUserId,
    amountCents: fact.money?.amountCents ?? 0,
    valid: ok,
    voided: false,
  };
  ledger.settlements.set(fact.settlementId, settlement);
  if (!ok) return;
  ledger.balances = applyRows(ledger.balances, settlementRows(settlement), 1);
}

function voidAccepted(ledger: ReferenceLedger, fact: DecryptedSettlementVoid): boolean {
  if (!fact.signatureValid) return false;
  const settlement = ledger.settlements.get(fact.settlementId);
  if (settlement === undefined || !settlement.valid) return false;
  if (settlement.voided) return false;
  const debtorUser =
    settlement.fromKind === "user" ? settlement.fromId : (ledger.guestClaims.get(settlement.fromId) ?? null);
  if (fact.authorId !== debtorUser && fact.authorId !== settlement.toUserId) return false;
  if (ledger.members.get(fact.authorId) !== "accepted") return false;
  return !departedNetWouldMove(ledger, settlementRows(settlement), []);
}

function applySettlementVoid(ledger: ReferenceLedger, fact: DecryptedSettlementVoid): void {
  if (!voidAccepted(ledger, fact)) return;
  const settlement = ledger.settlements.get(fact.settlementId);
  if (settlement === undefined) return;
  settlement.voided = true;
  ledger.balances = applyRows(ledger.balances, settlementRows(settlement), -1);
}

function claimAccepted(ledger: ReferenceLedger, fact: DecryptedGuestClaim): boolean {
  if (ledger.guestClaims.has(fact.guestId)) return false;
  if (ledger.members.get(fact.userId) !== "accepted") return false;
  const bills = activeBillsOf(ledger, fact.guestId);
  return bills.length > 0 && bills.every((money) => !peopleOn(ledger, money).includes(fact.userId));
}

export function referenceFold(groupId: string, facts: readonly DecryptedFact[]): ReferenceLedger {
  const ledger: ReferenceLedger = {
    groupId,
    members: new Map(),
    departedUserIds: new Set(),
    expenses: new Map(),
    settlements: new Map(),
    guestClaims: new Map(),
    balances: [],
  };
  for (const fact of facts) {
    if (fact.groupId !== groupId) continue;
    switch (fact.kind) {
      case "membership":
        ledger.members.set(fact.userId, fact.change);
        if (fact.change === "departed") ledger.departedUserIds.add(fact.userId);
        break;
      case "expense_version":
        applyExpenseVersion(ledger, fact);
        break;
      case "settlement":
        applySettlement(ledger, fact);
        break;
      case "settlement_void":
        applySettlementVoid(ledger, fact);
        break;
      case "guest_claim":
        if (claimAccepted(ledger, fact)) ledger.guestClaims.set(fact.guestId, fact.userId);
        break;
    }
  }
  return ledger;
}

export function referenceBalances(ledger: ReferenceLedger): BalanceRow[] {
  const rows = new Map<string, BalanceRow>();
  for (const row of ledger.balances) {
    const claimerId = row.kind === "guest" ? ledger.guestClaims.get(row.participantId) : undefined;
    const kind: ParticipantKind = claimerId === undefined ? row.kind : "user";
    const participantId = claimerId ?? row.participantId;
    const key = `${kind}:${participantId}`;
    const merged = rows.get(key) ?? { kind, participantId, netCents: 0 };
    merged.netCents += row.netCents;
    rows.set(key, merged);
  }
  return Array.from(rows.values())
    .filter((row) => row.netCents !== 0)
    .sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "user" ? -1 : 1;
      if (a.participantId < b.participantId) return -1;
      if (a.participantId > b.participantId) return 1;
      return 0;
    });
}
