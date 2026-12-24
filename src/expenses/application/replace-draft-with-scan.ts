import { DEFAULT_GROUP_CHOICE, useDraftStore } from "@/expenses/application/draft-store";
import type { ScanDraftCandidate } from "@/expenses/domain/scan-to-draft";

/**
 * Commits a scanned receipt draft replacement in exactly ONE store transition.
 *
 * Persist partialize (bill-store.ts:1283-1295) observes a single snapshot,
 * guaranteeing a single atomic localStorage write with no intermediate states.
 * Note: frozen store; setState is the deliberate seam for atomic draft replacement.
 */
export function replaceDraftWithScan(candidate: ScanDraftCandidate): void {
  useDraftStore.setState({
    expense: candidate.expense,
    totalAmountInput: 0,
    participants: candidate.participants,
    guests: candidate.guests,
    items: candidate.items,
    payers: [],
    splits: [],
    billSplits: [],
    occurredOn: candidate.occurredOn,
    draftKey: crypto.randomUUID(),
    receiptAccessKey: null,
    ...DEFAULT_GROUP_CHOICE,
  });
}
