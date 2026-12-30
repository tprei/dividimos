"use client";

import { Trash2 } from "lucide-react";
import { inlineFieldClass } from "@/expenses/ui/inline-field";
import { cn } from "@/shared/ui/cn";
import { IconButton } from "@/shared/ui/icon-button";

export interface ReceiptAdjustmentRowProps {
  inputId: string;
  name: string;
  isDiscount: boolean;
  amountText: string;
  problem: string | null;
  /** Id of a message about the whole bill that this amount causes. */
  totalsProblemId?: string;
  onAmountChange: (text: string) => void;
  onRemove: () => void;
}

export function ReceiptAdjustmentRow({
  inputId,
  name,
  isDiscount,
  amountText,
  problem,
  totalsProblemId,
  onAmountChange,
  onRemove,
}: ReceiptAdjustmentRowProps) {
  const ownProblemId = `${inputId}-error`;
  const problemId = problem === null ? totalsProblemId : ownProblemId;

  return (
    <div>
      <div className="flex min-h-11 flex-wrap items-center gap-x-2">
        <label
          htmlFor={inputId}
          className="max-w-full flex-1 basis-16 py-1 leading-5 wrap-break-word text-muted-foreground large-text:basis-full"
        >
          {name}
        </label>
        <span className="ml-auto flex min-w-0 items-center">
          <label htmlFor={inputId} className={cn(inlineFieldClass, "min-w-0 px-2")}>
            <span aria-hidden="true" className="min-w-7 shrink-0 text-right text-muted-foreground">
              {isDiscount && <span className="font-semibold text-foreground">−</span>}
              R$
            </span>
            <input
              id={inputId}
              value={amountText}
              onChange={(event) => onAmountChange(event.target.value)}
              onFocus={(event) => event.currentTarget.select()}
              inputMode="decimal"
              enterKeyHint="done"
              autoComplete="off"
              placeholder="0,00"
              aria-label={isDiscount ? `${name} (valor descontado em R$)` : `${name} (valor em R$)`}
              aria-invalid={problemId !== undefined || undefined}
              aria-describedby={problemId}
              className="-my-2 h-11 w-20 min-w-11 bg-transparent text-right text-base font-semibold tabular-nums outline-none placeholder:font-normal placeholder:text-muted-foreground fine-only:text-sm"
            />
          </label>
          <IconButton
            aria-label={`Remover ${name}`}
            onClick={onRemove}
            className="-mr-3 text-muted-foreground hover:text-destructive-text"
          >
            <Trash2 aria-hidden="true" />
          </IconButton>
        </span>
      </div>
      {problem !== null && (
        <p id={ownProblemId} className="pb-2 leading-5 text-destructive-text">
          {problem}
        </p>
      )}
    </div>
  );
}
