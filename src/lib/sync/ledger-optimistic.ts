import { applyFact, type GroupLedgerState } from "@/lib/ledger/facts/fold";
import type { ContentV1, DecryptedFact } from "@/lib/ledger/facts/types";
import {
  validateExpenseVersion,
  validateGuestClaim,
  validateSettlement,
  validateSettlementVoid,
  type FactValidation,
} from "@/lib/ledger/facts/validate";
import { getAuthGeneration } from "@/shared/backend/session";

export type PendingLedgerFact = {
  token: symbol;
  authGeneration: number;
  groupId: string;
  fact: DecryptedFact;
  content?: ContentV1;
};

let pending: readonly PendingLedgerFact[] = [];

/**
 * Shows a sealed fact on top of its group's confirmed fold until the
 * returned function removes it. Nothing here is persisted or sent.
 */
export function stageLedgerFact(groupId: string, fact: DecryptedFact, content?: ContentV1): () => void {
  const token = Symbol(groupId);
  pending = [...pending, { token, authGeneration: getAuthGeneration(), groupId, fact, content }];
  return () => {
    pending = pending.filter((staged) => staged.token !== token);
  };
}

function verdictOf(state: GroupLedgerState, fact: DecryptedFact): FactValidation {
  switch (fact.kind) {
    case "expense_version":
      return validateExpenseVersion(state, fact);
    case "settlement":
      return validateSettlement(state, fact);
    case "settlement_void":
      return validateSettlementVoid(state, fact);
    case "guest_claim":
      return validateGuestClaim(state, fact);
    case "membership":
      return { ok: true };
  }
}

/**
 * Folds this account's pending facts in issue order, each at the next local
 * seq. A fact whose slot is already taken, by its own confirmed append or by
 * whoever won it, no longer validates and is left out.
 */
function overlay(confirmed: GroupLedgerState): { state: GroupLedgerState; shown: PendingLedgerFact[] } {
  const auth = getAuthGeneration();
  let state = confirmed;
  let paymentOperations: Set<string> | undefined;
  const shown: PendingLedgerFact[] = [];
  for (const entry of pending) {
    if (entry.groupId !== confirmed.groupId || entry.authGeneration !== auth) continue;
    if (entry.fact.kind === "settlement") {
      paymentOperations ??= new Set(Array.from(confirmed.settlements.values(), ({ operationId }) => operationId));
      if (paymentOperations.has(entry.fact.operationId)) continue;
      paymentOperations.add(entry.fact.operationId);
    }
    const fact = { ...entry.fact, seq: state.lastSeq + 1 };
    if (!verdictOf(state, fact).ok) continue;
    state = applyFact(state, fact);
    shown.push(entry);
  }
  return { state, shown };
}

export function optimisticLedgerState(confirmed: GroupLedgerState): GroupLedgerState {
  return overlay(confirmed).state;
}

/** Whether any pending fact is shown over this confirmed fold. */
export function hasStagedFacts(confirmed: GroupLedgerState): boolean {
  return overlay(confirmed).shown.length > 0;
}

/** The content of each expense version the overlay of `confirmed` shows. */
export function optimisticContents(confirmed: GroupLedgerState): Map<string, Map<number, ContentV1>> {
  const contents = new Map<string, Map<number, ContentV1>>();
  for (const { fact, content } of overlay(confirmed).shown) {
    if (fact.kind !== "expense_version" || content === undefined) continue;
    const versions = contents.get(fact.expenseId) ?? new Map<number, ContentV1>();
    versions.set(fact.versionNo, content);
    contents.set(fact.expenseId, versions);
  }
  return contents;
}
