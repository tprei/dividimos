import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import type { usePayerSplit } from "@/expenses/ui/division/use-payer-split";
import { guestCannotPay } from "@/people/domain/guest-payer";

/** Everybody of the bill, with the guests last and faded: only people with an account can pay. */
export function payerChoices(people: readonly SplitPerson[]): SplitPerson[] {
  return people
    .map((person) => (person.isGuest ? { ...person, whyNot: guestCannotPay(person.label) } : person))
    .toSorted((a, b) => Number(a.isGuest) - Number(b.isGuest));
}

/** The payer controls, wired to the payer draft. */
export function payerSplitProps(split: ReturnType<typeof usePayerSplit>, people: readonly SplitPerson[]) {
  return {
    payers: payerChoices(people),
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
