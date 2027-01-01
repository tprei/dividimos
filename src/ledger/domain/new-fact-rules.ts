import type { DecryptedExpenseVersion, DecryptedSettlement } from "./facts";
import {
  accountsOn,
  displayedUserNet,
  guestIdsOf,
  invalid,
  isAccepted,
  validateExpenseVersion,
  validateSettlement,
  type FactValidation,
} from "./fact-rules";
import type { ExpenseCurrentVersion, GroupLedgerState } from "./fold";
import { contributingRowsOf, expenseRows, foldKey } from "./nets";

function guestNet(state: GroupLedgerState, guestId: string): number {
  return state.rawNets.get(foldKey("guest", guestId)) ?? 0;
}

/**
 * A guest has no account, so nobody could pay them back or confirm it.
 * What would leave a guest with money to receive waits until the payment they made is corrected.
 */
function leavesGuestOwed(state: GroupLedgerState, fact: DecryptedExpenseVersion): boolean {
  const entry = state.expenses.get(fact.expenseId);
  const before = entry === undefined ? new Map<string, number>() : contributingRowsOf(entry);
  const after =
    fact.lifecycle === "active" && fact.money !== null ? expenseRows(fact.money) : new Map<string, number>();
  return [...new Set([...before.keys(), ...after.keys()])].some((key) => {
    if (!key.startsWith("guest:") || state.guestClaims.has(key.slice("guest:".length))) return false;
    const delta = (after.get(key) ?? 0) - (before.get(key) ?? 0);
    return delta > 0 && (state.rawNets.get(key) ?? 0) + delta > 0;
  });
}

/**
 * Whoever claimed a guest goes on a bill by account, once. The guest only stays on a bill that already had them, or
 * comes in with a room, where the host may have said who they are right before they claimed it.
 */
function peopleRefusal(
  state: GroupLedgerState,
  fact: DecryptedExpenseVersion,
  current: ExpenseCurrentVersion | null,
): FactValidation | null {
  if (fact.money === null) return null;
  const accounts = accountsOn(state, fact.money);
  if (current?.moneyJson !== fact.moneyJson) {
    const guestsBefore = current === null ? [] : guestIdsOf(current.money);
    const added = guestIdsOf(fact.money).filter((guestId) => !guestsBefore.includes(guestId));
    const comesFromRoom = current === null && fact.money.assignmentRoomId !== null;
    if (!comesFromRoom && added.some((guestId) => state.guestClaims.has(guestId))) {
      return invalid("guest_already_claimed");
    }
    if (new Set(accounts).size !== accounts.length) return invalid("person_listed_twice");
  }
  const restores = current?.lifecycle === "deleted" && fact.lifecycle === "active";
  if (restores && accounts.some((userId) => !isAccepted(state, userId))) {
    return invalid("restore_participant_not_accepted");
  }
  return null;
}

/**
 * Whether this device may write a version. It asks for more than the fold does: a version that is already signed
 * counts even when these limits would refuse it today, so a history reads the same in every release.
 */
export function checkNewExpenseVersion(state: GroupLedgerState, fact: DecryptedExpenseVersion): FactValidation {
  const verdict = validateExpenseVersion(state, fact);
  if (!verdict.ok && verdict.reason !== "departed_member_net_change") return verdict;
  const refusal = peopleRefusal(state, fact, state.expenses.get(fact.expenseId)?.current ?? null);
  if (refusal !== null) return refusal;
  return verdict.ok && leavesGuestOwed(state, fact) ? invalid("guest_would_be_owed") : verdict;
}

/** Whether this device may write a payment. Nobody pays more than they owe in the group, whoever they pay. */
export function checkNewSettlement(state: GroupLedgerState, fact: DecryptedSettlement): FactValidation {
  const verdict = validateSettlement(state, fact);
  if (!verdict.ok || fact.money === null) return verdict;
  const payerNet = fact.fromKind === "user" ? displayedUserNet(state, fact.fromId) : guestNet(state, fact.fromId);
  return fact.money.amountCents > -payerNet ? invalid("settlement_overpay") : verdict;
}
