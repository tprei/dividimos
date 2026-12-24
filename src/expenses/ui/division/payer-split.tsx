"use client";

import { Info } from "lucide-react";
import { GUEST_PAYER_NOTICE } from "@/expenses/ui/wizard/payer-copy";
import { SplitEditor, type SplitEditorProps, type SplitPerson } from "./split-editor";

export interface PayerSplitProps extends Omit<SplitEditorProps, "label" | "people" | "emptyText" | "shareVerb"> {
  /** Account holders who could have paid; guests never can. */
  payers: readonly SplitPerson[];
  hasGuests: boolean;
}

/** "Quem pagou" when more than one person did: the split editor over the people who can pay. */
export function PayerSplit({ payers, hasGuests, ...editor }: PayerSplitProps) {
  return (
    <div className="space-y-2">
      <SplitEditor {...editor} label="Quem pagou" people={payers} emptyText="Escolha quem pagou." shareVerb="pagou" />
      {hasGuests && <GuestPayerNotice />}
    </div>
  );
}

export function GuestPayerNotice() {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground split-typing:hidden">
      <Info aria-hidden="true" className="size-3.5 shrink-0" />
      {GUEST_PAYER_NOTICE}
    </p>
  );
}
