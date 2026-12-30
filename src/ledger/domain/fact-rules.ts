import type {
  DecryptedExpenseVersion,
  DecryptedGuestClaim,
  DecryptedSettlement,
  DecryptedSettlementVoid,
  MoneyV1,
  SettlementMoneyV1,
} from "./facts";
import type { ExpenseFoldEntry, GroupLedgerState, SettlementFoldEntry } from "./fold";
import { contributingRowsOf, expenseRows, foldKey } from "./nets";

export type FactInvalidReason =
  | "bad_signature"
  | "unsupported_schema"
  | "money_invalid"
  | "participant_ids_mismatch"
  | "guest_ids_mismatch"
  | "participant_not_member"
  | "author_not_accepted"
  | "author_not_participant"
  | "editor_not_allowed"
  | "assignment_room_editor"
  | "assignment_room_changed"
  | "duplicate_version"
  | "expense_not_created"
  | "created_deleted"
  | "expense_deleted"
  | "lifecycle_money_mismatch"
  | "restore_participant_not_accepted"
  | "departed_member_net_change"
  | "guest_id_collision"
  | "guest_already_claimed"
  | "person_listed_twice"
  | "guest_would_be_owed"
  | "duplicate_settlement"
  | "self_settlement"
  | "settlement_author_not_party"
  | "guest_settlement_author"
  | "settlement_guest_unknown"
  | "settlement_guest_claimed"
  | "settlement_guest_former"
  | "settlement_participant_not_member"
  | "overpay_mirror_mismatch"
  | "settlement_overpay"
  | "settlement_unknown"
  | "void_author_not_party"
  | "void_author_not_accepted"
  | "settlement_already_voided"
  | "claim_guest_unknown"
  | "claim_guest_claimed"
  | "claim_user_not_accepted"
  | "claim_user_already_participant";

export type EditRefusal = Extract<FactInvalidReason, "editor_not_allowed" | "assignment_room_editor">;

export type FactValidation = { ok: true } | { ok: false; reason: FactInvalidReason };

const ok: FactValidation = { ok: true };
const invalid = (reason: FactInvalidReason): FactValidation => ({ ok: false, reason });

function userParticipantIdsOf(money: MoneyV1): string[] {
  const ids: string[] = [];
  for (const participant of money.participants) {
    if (participant.kind === "user") ids.push(participant.userId);
  }
  return ids;
}

function guestIdsOf(money: MoneyV1): string[] {
  const ids: string[] = [];
  for (const participant of money.participants) {
    if (participant.kind === "guest") ids.push(participant.guestId);
  }
  return ids;
}

/** Everyone a bill lists who has an account. Whoever claimed a guest is on every bill that guest is on. */
function accountsOn(state: GroupLedgerState, money: MoneyV1): string[] {
  return money.participants.flatMap((participant) => {
    const userId = participant.kind === "user" ? participant.userId : state.guestClaims.get(participant.guestId);
    return userId === undefined ? [] : [userId];
  });
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = [...a].sort();
  const right = [...b].sort();
  return left.every((id, index) => id === right[index]);
}

function isAccepted(state: GroupLedgerState, userId: string): boolean {
  return state.members.get(userId) === "accepted";
}

export function isFormerMember(state: GroupLedgerState, userId: string): boolean {
  const status = state.members.get(userId);
  if (status === "accepted") return false;
  return status === undefined || state.departedUserIds.has(userId);
}

function ownerUserOf(state: GroupLedgerState, key: string): string | null {
  const separator = key.indexOf(":");
  const kind = key.slice(0, separator);
  const id = key.slice(separator + 1);
  if (kind === "user") return id;
  return state.guestClaims.get(id) ?? null;
}

/**
 * Former members keep their net: a change is allowed only when it lands the
 * net exactly on zero (the handoff's "can't move a departed member's balance
 * to non-zero").
 */
function movesFormerMemberNet(
  state: GroupLedgerState,
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, number>,
): boolean {
  const deltas = new Map<string, number>();
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const delta = (after.get(key) ?? 0) - (before.get(key) ?? 0);
    if (delta === 0) continue;
    const owner = ownerUserOf(state, key);
    if (owner === null) continue;
    deltas.set(owner, (deltas.get(owner) ?? 0) + delta);
  }
  for (const [userId, delta] of deltas) {
    if (delta === 0 || !isFormerMember(state, userId)) continue;
    if (displayedUserNet(state, userId) + delta !== 0) return true;
  }
  return false;
}

/**
 * A guest has no account, so nobody could pay them back or confirm it: the group never owes one.
 * What would leave a guest with money to receive is refused until the payment they made is corrected.
 */
function leavesGuestOwed(
  state: GroupLedgerState,
  guestIds: readonly string[],
  before: ReadonlyMap<string, number>,
  after: ReadonlyMap<string, number>,
): boolean {
  return guestIds.some((guestId) => {
    if (state.guestClaims.has(guestId)) return false;
    const key = foldKey("guest", guestId);
    const delta = (after.get(key) ?? 0) - (before.get(key) ?? 0);
    return delta > 0 && (state.rawNets.get(key) ?? 0) + delta > 0;
  });
}

/** Why this person cannot edit, delete or restore the expense. Null when they can. */
export function editRefusalOf(state: GroupLedgerState, entry: ExpenseFoldEntry, userId: string): EditRefusal | null {
  if (entry.creatorId === userId) return null;
  if (entry.current === null || !accountsOn(state, entry.current.money).includes(userId)) return "editor_not_allowed";
  return entry.v1AssignmentRoomId === null ? null : "assignment_room_editor";
}

export function validateExpenseVersion(
  state: GroupLedgerState,
  fact: DecryptedExpenseVersion,
): FactValidation {
  if (!fact.signatureValid) return invalid("bad_signature");
  if (fact.schemaVersion !== 1) return invalid("unsupported_schema");
  const money = fact.money;
  if (money === null || fact.moneyJson === null) return invalid("money_invalid");
  const userIds = userParticipantIdsOf(money);
  if (!sameIds(fact.participantUserIds, userIds)) return invalid("participant_ids_mismatch");
  const guestIds = guestIdsOf(money).sort();
  if (fact.guestIds.length !== guestIds.length || guestIds.some((id, i) => id !== fact.guestIds[i])) {
    return invalid("guest_ids_mismatch");
  }

  const entry = state.expenses.get(fact.expenseId);
  if (fact.versionNo !== (entry?.lastVersionNo ?? 0) + 1) return invalid("duplicate_version");

  if (!isAccepted(state, fact.authorId)) return invalid("author_not_accepted");
  if (fact.versionNo === 1) {
    if (fact.lifecycle !== "active") return invalid("created_deleted");
    if (!userIds.includes(fact.authorId)) return invalid("author_not_participant");
  } else if (entry === undefined || entry.creatorId === null || entry.current === null) {
    return invalid("expense_not_created");
  }

  const current = entry?.current ?? null;
  const accountsBefore = current === null ? [] : accountsOn(state, current.money);
  for (const userId of userIds) {
    if (accountsBefore.includes(userId)) continue;
    const status = state.members.get(userId);
    if (status !== "accepted" && status !== "invited") return invalid("participant_not_member");
  }

  const guestsBefore = current === null ? [] : guestIdsOf(current.money);
  for (const guestId of guestIds) {
    if (state.members.has(guestId)) return invalid("guest_id_collision");
    // Whoever claimed a guest goes on a bill by account. The guest only stays on a bill that already had them.
    if (state.guestClaims.has(guestId) && !guestsBefore.includes(guestId)) return invalid("guest_already_claimed");
  }
  const accounts = accountsOn(state, money);
  if (new Set(accounts).size !== accounts.length) return invalid("person_listed_twice");

  if (entry !== undefined && current !== null) {
    const refusal = editRefusalOf(state, entry, fact.authorId);
    if (refusal === "editor_not_allowed") return invalid(refusal);
    if (money.assignmentRoomId !== entry.v1AssignmentRoomId) return invalid("assignment_room_changed");
    if (refusal !== null) return invalid(refusal);

    if (current.lifecycle === "deleted") {
      if (fact.lifecycle === "deleted") return invalid("expense_deleted");
      if (fact.moneyJson !== current.moneyJson) return invalid("lifecycle_money_mismatch");
      for (const userId of accounts) {
        if (!isAccepted(state, userId)) return invalid("restore_participant_not_accepted");
      }
    } else if (fact.lifecycle === "deleted" && fact.moneyJson !== current.moneyJson) {
      return invalid("lifecycle_money_mismatch");
    }
  }

  const before = entry === undefined ? new Map<string, number>() : contributingRowsOf(entry);
  const after = fact.lifecycle === "active" ? expenseRows(money) : new Map<string, number>();
  if (movesFormerMemberNet(state, before, after)) return invalid("departed_member_net_change");
  if (leavesGuestOwed(state, [...guestsBefore, ...guestIds], before, after)) return invalid("guest_would_be_owed");

  return ok;
}

function displayedUserNet(state: GroupLedgerState, userId: string): number {
  let net = state.rawNets.get(foldKey("user", userId)) ?? 0;
  for (const [guestId, claimerId] of state.guestClaims) {
    if (claimerId === userId) net += state.rawNets.get(foldKey("guest", guestId)) ?? 0;
  }
  return net;
}

/** What each active bill that lists the guest divides. */
function activeBillsWith(state: GroupLedgerState, guestId: string): MoneyV1[] {
  return [...state.expenses.values()].flatMap(({ current }) =>
    current?.lifecycle === "active" && guestIdsOf(current.money).includes(guestId) ? [current.money] : [],
  );
}

/**
 * Whether a payment this big fits: the debtor still owes, and the creditor is still owed, at least this much.
 * `allowOverpay` lifts the limit between members. A guest never pays more than they owe.
 */
export function debtCovers(
  state: GroupLedgerState,
  payment: Pick<DecryptedSettlement, "fromKind" | "fromId" | "toUserId">,
  { amountCents, allowOverpay }: Pick<SettlementMoneyV1, "amountCents" | "allowOverpay">,
): boolean {
  const debtorNet =
    payment.fromKind === "user"
      ? displayedUserNet(state, payment.fromId)
      : (state.rawNets.get(foldKey("guest", payment.fromId)) ?? 0);
  if (allowOverpay) return payment.fromKind === "user" || amountCents <= -debtorNet;
  const creditorNet = displayedUserNet(state, payment.toUserId);
  return debtorNet < 0 && creditorNet > 0 && amountCents <= Math.min(-debtorNet, creditorNet);
}

export function validateSettlement(state: GroupLedgerState, fact: DecryptedSettlement): FactValidation {
  if (state.settlements.has(fact.settlementId)) return invalid("duplicate_settlement");
  if (!fact.signatureValid) return invalid("bad_signature");
  if (fact.schemaVersion !== 1) return invalid("unsupported_schema");
  const money = fact.money;
  if (money === null) return invalid("money_invalid");
  if (fact.allowOverpay !== money.allowOverpay) return invalid("overpay_mirror_mismatch");
  if (fact.fromKind === "user" && fact.fromId === fact.toUserId) return invalid("self_settlement");

  if (fact.fromKind === "user") {
    if (fact.authorId !== fact.fromId && fact.authorId !== fact.toUserId) {
      return invalid("settlement_author_not_party");
    }
    if (!isAccepted(state, fact.fromId)) return invalid("settlement_participant_not_member");
  } else {
    if (fact.authorId !== fact.toUserId) return invalid("guest_settlement_author");
    if (!state.guestLabels.has(fact.fromId)) return invalid("settlement_guest_unknown");
    if (state.guestClaims.has(fact.fromId)) return invalid("settlement_guest_claimed");
    if (activeBillsWith(state, fact.fromId).length === 0) return invalid("settlement_guest_former");
  }
  if (!isAccepted(state, fact.toUserId)) return invalid("settlement_participant_not_member");

  if (!debtCovers(state, fact, money)) return invalid("settlement_overpay");

  return ok;
}

function settlementRows(settlement: SettlementFoldEntry): Map<string, number> {
  return new Map([
    [foldKey(settlement.fromKind, settlement.fromId), settlement.amountCents],
    [foldKey("user", settlement.toUserId), -settlement.amountCents],
  ]);
}

export function validateSettlementVoid(
  state: GroupLedgerState,
  fact: DecryptedSettlementVoid,
): FactValidation {
  if (!fact.signatureValid) return invalid("bad_signature");
  const settlement = state.settlements.get(fact.settlementId);
  if (settlement === undefined || !settlement.valid) return invalid("settlement_unknown");
  if (settlement.voided) return invalid("settlement_already_voided");
  const debtorUser =
    settlement.fromKind === "user" ? settlement.fromId : (state.guestClaims.get(settlement.fromId) ?? null);
  if (fact.authorId !== debtorUser && fact.authorId !== settlement.toUserId) {
    return invalid("void_author_not_party");
  }
  if (!isAccepted(state, fact.authorId)) return invalid("void_author_not_accepted");
  if (movesFormerMemberNet(state, settlementRows(settlement), new Map())) {
    return invalid("departed_member_net_change");
  }
  return ok;
}

export function validateGuestClaim(state: GroupLedgerState, fact: DecryptedGuestClaim): FactValidation {
  if (state.guestClaims.has(fact.guestId)) return invalid("claim_guest_claimed");
  if (!isAccepted(state, fact.userId)) return invalid("claim_user_not_accepted");
  const bills = activeBillsWith(state, fact.guestId);
  if (bills.length === 0) return invalid("claim_guest_unknown");
  if (bills.some((money) => accountsOn(state, money).includes(fact.userId))) {
    return invalid("claim_user_already_participant");
  }
  return ok;
}
