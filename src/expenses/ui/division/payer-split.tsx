"use client";

import { guestCannotPay } from "@/people/domain/guest-payer";
import { SplitEditor, type SplitPerson } from "./split-editor";
import type { SplitDraftControls } from "./use-split-draft";

export interface PayerSplitProps {
  /** Who could have paid, and the guests, who say why they cannot. */
  payers: readonly SplitPerson[];
  split: SplitDraftControls;
}

/** Everybody of the bill, with the guests last and faded: only people with an account can pay. */
export function payerChoices(people: readonly SplitPerson[]): SplitPerson[] {
  return people
    .map((person) => (person.isGuest ? { ...person, whyNot: guestCannotPay(person.label) } : person))
    .toSorted((a, b) => Number(a.isGuest) - Number(b.isGuest));
}

/** "Quem pagou" when more than one person did: the split editor over the people who can pay. */
export function PayerSplit({ payers, split }: PayerSplitProps) {
  return (
    <SplitEditor label="Quem pagou" people={payers} split={split} emptyText="Escolha quem pagou." shareVerb="pagou" />
  );
}
