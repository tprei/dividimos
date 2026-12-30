"use client";

import { Check, CircleQuestionMark, Pencil, Plus } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ReceiptDifference } from "@/expenses/domain/receipt-review";
import { AmountLine } from "@/expenses/ui/amount-line";
import { formatBRL } from "@/shared/kernel/cents";
import { PillButton } from "@/shared/ui/pill-button";

const TYPING_PAUSE_MS = 1000;
const TOTALS_MATCH = "O total bate com a nota";

export interface ReceiptDifferencePromptProps {
  printedCents: number;
  difference: ReceiptDifference | null;
  /** The bill has a problem to fix before its total can be compared. */
  blocked: boolean;
  onAddItem: (amountCents: number) => void;
  onAddAdjustment: (kind: "discount" | "other_fee", amountCents: number) => void;
  onGoToItems: () => void;
}

function differenceText(cents: number): string {
  return cents > 0
    ? `Faltam ${formatBRL(cents)} para bater com a nota`
    : `Sobram ${formatBRL(-cents)} em relação à nota`;
}

function useTextAfterTyping(text: string): string {
  const [announced, setAnnounced] = useState("");
  const lastText = useRef(text);
  useEffect(() => {
    if (text === lastText.current) return;
    const timer = window.setTimeout(() => {
      lastText.current = text;
      setAnnounced(text);
    }, TYPING_PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [text]);
  return announced;
}

export function ReceiptDifferencePrompt({
  printedCents,
  difference,
  blocked,
  onAddItem,
  onAddAdjustment,
  onGoToItems,
}: ReceiptDifferencePromptProps) {
  const headingId = useId();
  const [hadDifference, setHadDifference] = useState(false);
  const [correctingCents, setCorrectingCents] = useState<number | null>(null);
  const matches = !blocked && difference === null && printedCents > 0;
  const matchText = matches ? TOTALS_MATCH : "";
  const shown = blocked ? null : difference;
  const announced = useTextAfterTyping(shown === null ? matchText : differenceText(shown.cents));
  if (shown !== null && !hadDifference) setHadDifference(true);

  function choicesFor({ cents, lookFirst }: ReceiptDifference) {
    const itemChoice =
      cents > 0
        ? { label: "Faltou um item", Icon: Plus, choose: () => onAddItem(cents) }
        : {
            label: "Corrigir um item",
            Icon: Pencil,
            choose: () => {
              setCorrectingCents(cents);
              onGoToItems();
            },
          };
    const adjustmentChoice =
      cents > 0
        ? { label: "Faltou uma taxa", Icon: Plus, choose: () => onAddAdjustment("other_fee", cents) }
        : { label: "Faltou um desconto", Icon: Plus, choose: () => onAddAdjustment("discount", -cents) };
    return lookFirst === "items" ? [itemChoice, adjustmentChoice] : [adjustmentChoice, itemChoice];
  }

  return (
    <>
      <p role="status" className="sr-only">
        {announced}
      </p>
      {shown !== null && (
        <section aria-labelledby={headingId} className="border-t border-border bg-muted/60 px-4 pt-3 pb-1">
          <AmountLine label="Total na nota" cents={printedCents} />
          <h2 id={headingId} className="mt-1 flex items-start gap-1.5 leading-6 font-bold">
            <CircleQuestionMark aria-hidden="true" className="mt-1 size-4 shrink-0 text-warning-text" />
            <span className="min-w-0 text-balance">{differenceText(shown.cents)}</span>
          </h2>
          <div className="flex flex-wrap gap-x-2">
            {choicesFor(shown).map(({ label, Icon, choose }) => (
              <PillButton key={label} tone="outline" onClick={choose}>
                <Icon aria-hidden="true" />
                {label}
              </PillButton>
            ))}
          </div>
          {correctingCents === shown.cents && (
            <p className="pb-2 text-sm leading-5 text-muted-foreground">Toque no item errado para corrigir.</p>
          )}
        </section>
      )}
      {matches && hadDifference && (
        <p className="flex min-h-11 items-center gap-1.5 border-t border-border px-4 text-sm text-success-text">
          <Check aria-hidden="true" className="size-4 shrink-0" />
          {TOTALS_MATCH}
        </p>
      )}
    </>
  );
}
