import type {
  DecryptedExpenseVersion,
  DecryptedFact,
  DecryptedGuestClaim,
  DecryptedSettlement,
  DecryptedSettlementVoid,
  MoneyV1,
} from "./facts";
import { contributingRowsOf, foldKey } from "./nets";
import {
  type FactInvalidReason,
  type FactValidation,
  validateExpenseVersion,
  validateGuestClaim,
  validateSettlement,
  validateSettlementVoid,
} from "./fact-rules";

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

export type CachedGroupLedger = {
  foldVersion: number;
  groupId: string;
  lastSeq: number;
  state: GroupLedgerState;
  blockedAtSeq: number | null;
};
