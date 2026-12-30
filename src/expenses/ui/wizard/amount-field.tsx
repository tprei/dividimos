"use client";

import type { ComponentProps } from "react";
import { cn } from "@/shared/ui/cn";
import { CurrencyInput } from "@/shared/ui/currency-input";

export interface AmountFieldProps extends Pick<
  ComponentProps<typeof CurrencyInput>,
  "valueCents" | "onChangeCents" | "onValidityChange" | "unreadText" | "onUnreadText" | "ref" | "enterKeyHint"
> {
  autoFocus: boolean;
  className?: string;
}

/** The bill total, in one box that also focuses the number when "R$" is tapped. */
export function AmountField({ className, ...input }: AmountFieldProps) {
  return (
    <label
      className={cn(
        "flex h-14 min-w-0 items-center gap-2 rounded-panel border border-input bg-card px-3 transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 has-aria-invalid:border-destructive",
        className,
      )}
    >
      <span aria-hidden="true" className="text-base font-semibold text-muted-foreground">
        R$
      </span>
      <CurrencyInput
        {...input}
        aria-label="Valor total"
        className="h-13 min-w-0 flex-1 rounded-none border-0 bg-transparent p-0 text-left text-2xl font-bold tracking-tight focus-visible:ring-0 fine-only:text-2xl large-text:text-xl"
      />
    </label>
  );
}
