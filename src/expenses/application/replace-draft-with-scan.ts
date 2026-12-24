import { useDraftStore } from "@/expenses/application/draft-store";
import { emptyDraft } from "@/expenses/domain/expense-draft";
import type { ScanDraftCandidate } from "@/expenses/domain/scan-to-draft";

/** Replaces the whole draft in one store write, so a half-replaced draft is never saved on the device. */
export function replaceDraftWithScan(candidate: ScanDraftCandidate): void {
  useDraftStore.setState({ ...emptyDraft(), ...candidate });
}
