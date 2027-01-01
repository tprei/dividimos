"use client";

import { MoveHorizontal, Pencil } from "lucide-react";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { AmountRuler } from "@/shared/ui/amount-ruler";
import { Money, type MoneyProps } from "@/shared/ui/money";
import { Button } from "@/shared/ui/button";
import { CurrencyInput } from "@/shared/ui/currency-input";
import { haptics } from "@/shared/device/haptics";
import { halfCents, hasHalf } from "@/shared/ui/amount-ruler-steps";
import { formatBRL } from "@/shared/kernel/cents";
import { cn } from "@/shared/ui/cn";

export interface AmountChoiceProps {
  /** Nothing above it can be chosen. */
  maxCents: number;
  /** What "Tudo" is, when a typed amount may go past it. With zero there is nothing to offer, so the person types it. */
  wholeCents?: number;
  valueCents: number;
  onChange: (cents: number) => void;
  /** False while the typed text is not an amount that can be used. */
  onValidityChange?: (valid: boolean) => void;
  tone: Extract<MoneyProps["tone"], "negative" | "positive">;
  label: string;
  /** Goes before what the choice leaves open, such as "Depois disso, faltam". */
  leftLabel: string;
  disabled?: boolean;
}

type Mode = "cards" | "slide" | "type";

/** On a short screen the ruler opens below the fold of its dialog. */
function reveal(node: HTMLElement | null) {
  node?.scrollIntoView?.({ block: "nearest" });
}

/** All and half answer in one tap. "Outro" opens a ruler, and tapping its number opens the keyboard. */
export function AmountChoice({
  maxCents,
  wholeCents = maxCents,
  valueCents,
  onChange,
  onValidityChange,
  tone,
  label,
  leftLabel,
  disabled = false,
}: AmountChoiceProps) {
  const [pickedMode, setMode] = useState<Mode>("cards");
  const nothingWhole = wholeCents === 0;
  const mode = nothingWhole ? "type" : pickedMode;
  const [typedValid, setTypedValid] = useState(true);
  const half = hasHalf(wholeCents) ? halfCents(wholeCents) : null;
  const isOther = valueCents !== wholeCents && valueCents !== half;

  const pick = (cents: number) => {
    haptics.selectionChanged();
    onChange(cents);
    setMode("cards");
  };
  const reportValidity = (valid: boolean) => {
    setTypedValid(valid);
    onValidityChange?.(valid);
  };
  const dropUnusableText = useEffectEvent(() => {
    if (typedValid) return;
    onChange(wholeCents);
    reportValidity(true);
  });
  const forgetValidity = useEffectEvent(() => onValidityChange?.(true));
  // A debt that arrives or is settled takes the field away by itself, and nobody can fix text they no longer see.
  useEffect(() => {
    if (mode !== "type") dropUnusableText();
  }, [mode]);
  useEffect(() => () => forgetValidity(), []);
  const stopTyping = () => {
    if (valueCents === 0) onChange(wholeCents);
    reportValidity(true);
    setMode("slide");
  };

  return (
    <div role="group" aria-label={label}>
      {mode === "type" ? (
        <div
          className={cn(
            "flex min-h-16 items-center gap-2 rounded-panel border-2 border-primary bg-card pr-2 pl-4 font-bold",
            tone === "negative" ? "text-destructive-text" : "text-success-text",
          )}
          onKeyDown={(event) => {
            if (nothingWhole || (event.key !== "Enter" && event.key !== "Escape")) return;
            event.preventDefault();
            event.stopPropagation();
            if (event.key === "Escape" || typedValid) stopTyping();
          }}
        >
          <span aria-hidden="true" className="text-lg">
            R$
          </span>
          <CurrencyInput
            autoFocus={!nothingWhole}
            aria-label={label}
            valueCents={valueCents}
            maxCents={maxCents}
            onChangeCents={onChange}
            onValidityChange={reportValidity}
            disabled={disabled}
            className="h-12 flex-1 rounded-none border-0 bg-transparent p-0 text-left text-3xl font-bold tracking-tight text-inherit focus-visible:ring-0 fine-only:text-3xl"
          />
          {!nothingWhole && (
            <Button className="px-5 text-base" disabled={disabled || !typedValid} onClick={stopTyping}>
              OK
            </Button>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Choice
            label="Tudo"
            selected={valueCents === wholeCents}
            disabled={disabled}
            onClick={() => pick(wholeCents)}
          >
            <Money cents={wholeCents} tone={tone} className="leading-5 font-bold" />
          </Choice>
          {half !== null && (
            <Choice label="Metade" selected={valueCents === half} disabled={disabled} onClick={() => pick(half)}>
              <Money cents={half} tone={tone} className="leading-5 font-bold" />
            </Choice>
          )}
          {mode === "slide" ? (
            <Choice
              label="Outro"
              actionLabel={`Digitar outro valor, ${formatBRL(valueCents)}`}
              selected={isOther}
              disabled={disabled}
              className="grow-2"
              onClick={() => setMode("type")}
            >
              <span className="flex items-center gap-1">
                <Money cents={valueCents} tone={tone} className="text-xl leading-6 font-bold" />
                <Pencil aria-hidden="true" className="size-3.5 text-muted-foreground" />
              </span>
            </Choice>
          ) : (
            <Choice
              label="Outro"
              actionLabel={isOther ? `Outro valor, ${formatBRL(valueCents)}` : "Outro valor"}
              selected={isOther}
              disabled={disabled}
              onClick={() => {
                haptics.selectionChanged();
                setMode("slide");
              }}
            >
              {isOther ? (
                <Money cents={valueCents} tone={tone} className="leading-5 font-bold" />
              ) : (
                <MoveHorizontal aria-hidden="true" className="size-5 text-muted-foreground" />
              )}
            </Choice>
          )}
        </div>
      )}
      {mode === "slide" && (
        <div ref={reveal} className="-mx-4 mt-3 scroll-mb-10">
          <AmountRuler
            maxCents={maxCents}
            valueCents={valueCents}
            onChange={onChange}
            label={label}
            disabled={disabled}
          />
        </div>
      )}
      {(mode !== "cards" || valueCents < wholeCents) && (
        <p className="mt-2 text-center text-sm leading-5 text-muted-foreground">
          <LeftOpen
            maxCents={maxCents}
            wholeCents={wholeCents}
            valueCents={valueCents}
            valid={typedValid}
            leftLabel={leftLabel}
          />
        </p>
      )}
    </div>
  );
}

function LeftOpen({
  maxCents,
  wholeCents,
  valueCents,
  valid,
  leftLabel,
}: {
  maxCents: number;
  wholeCents: number;
  valueCents: number;
  valid: boolean;
  leftLabel: string;
}) {
  if (!valid || wholeCents === 0)
    return (
      <>
        O máximo é <Money cents={maxCents} size="sm" className="text-foreground" />
      </>
    );
  if (valueCents >= wholeCents) return wholeCents < maxCents ? "Vocês ficam em dia" : "Fica tudo quitado";
  return (
    <>
      {leftLabel} <Money cents={wholeCents - valueCents} size="sm" className="text-foreground" />
    </>
  );
}

function Choice({
  label,
  actionLabel,
  selected,
  disabled,
  onClick,
  className,
  children,
}: {
  label: string;
  /** What a screen reader hears when the visible label and amount are not enough. */
  actionLabel?: string;
  selected: boolean;
  disabled: boolean;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={actionLabel}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex min-h-16 min-w-fit flex-1 flex-col items-center justify-center gap-0.5 rounded-panel border px-1.5 whitespace-nowrap outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
        selected ? "border-primary bg-primary/10" : "border-border bg-card hover:bg-muted/60",
        className,
      )}
    >
      <span className="text-sm leading-4 text-muted-foreground">{label}</span>
      {children}
    </button>
  );
}
