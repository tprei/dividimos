"use client";

import { SplitEditor, type SplitEditorProps, type SplitPerson } from "./split-editor";

export interface PayerSplitProps extends Omit<SplitEditorProps, "label" | "people" | "emptyText" | "shareVerb"> {
  /** Who could have paid, and the guests, who say why they cannot. */
  payers: readonly SplitPerson[];
}

/** "Quem pagou" when more than one person did: the split editor over the people who can pay. */
export function PayerSplit({ payers, ...editor }: PayerSplitProps) {
  return (
    <SplitEditor {...editor} label="Quem pagou" people={payers} emptyText="Escolha quem pagou." shareVerb="pagou" />
  );
}
