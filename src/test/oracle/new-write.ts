import {
  validateGuestClaim,
  validateSettlementVoid,
  type FactInvalidReason,
  type FactValidation,
} from "@/ledger/domain/fact-rules";
import type { DecryptedFact } from "@/ledger/domain/facts";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import { checkNewExpenseVersion, checkNewSettlement } from "@/ledger/domain/new-fact-rules";

function verdictOn(state: GroupLedgerState, fact: DecryptedFact): FactValidation {
  switch (fact.kind) {
    case "expense_version":
      return checkNewExpenseVersion(state, fact);
    case "settlement":
      return checkNewSettlement(state, fact);
    case "settlement_void":
      return validateSettlementVoid(state, fact);
    case "guest_claim":
      return validateGuestClaim(state, fact);
    case "membership":
      return { ok: true };
  }
}

/** Why the app would not send this fact on top of what it has. Null when it would. */
export function refusalToWrite(state: GroupLedgerState, fact: DecryptedFact): FactInvalidReason | null {
  const verdict = verdictOn(state, fact);
  return verdict.ok ? null : verdict.reason;
}
