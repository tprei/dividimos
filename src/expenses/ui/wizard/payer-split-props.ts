import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import type { usePayerSplit } from "@/expenses/ui/division/use-payer-split";

/** The payer controls, wired to the payer draft. Only people with an account can pay. */
export function payerSplitProps(split: ReturnType<typeof usePayerSplit>, people: SplitPerson[]) {
  return {
    payers: people.filter((person) => !person.isGuest),
    mode: split.draft.mode,
    onModeChange: split.setMode,
    included: split.draft.included,
    onToggle: split.toggle,
    basisPointsById: split.draft.percent.shares,
    centsById: split.centsById,
    onShareChange: split.setShare,
    completable: split.completable,
    onComplete: split.complete,
    onSplitEvenly: split.canSplitEvenly ? split.splitEvenly : null,
    remainderCents: split.remainderCents,
  };
}
