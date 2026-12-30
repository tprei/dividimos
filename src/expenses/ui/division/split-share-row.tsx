"use client";

import { useState } from "react";
import { percentText } from "@/expenses/domain/item-division";
import type { DivisionMethod } from "@/ledger/domain/expense-record";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { JOINING_TEXT, UserAvatar } from "@/people/ui/user-avatar";
import { haptics } from "@/shared/device/haptics";
import { formatBRL } from "@/shared/kernel/cents";
import { parseAllocationPercentText } from "@/shared/kernel/decimal-text";
import { cn } from "@/shared/ui/cn";
import { CurrencyInput } from "@/shared/ui/currency-input";
import { PillButton } from "@/shared/ui/pill-button";
import { SelectionMark } from "@/shared/ui/selection-mark";
import { ShareSlider, type ShareGesture } from "./share-slider";
import type { SplitPerson } from "./split-editor";

function percentLabel(basisPoints: number): string {
  return basisPoints % 100 === 0 ? String(basisPoints / 100) : percentText(basisPoints);
}

function PercentInput({
  basisPoints,
  onChange,
  label,
}: {
  basisPoints: number;
  onChange: (basisPoints: number) => void;
  label: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const [committed, setCommitted] = useState(basisPoints);
  const [seen, setSeen] = useState(basisPoints);
  if (basisPoints !== seen) {
    setSeen(basisPoints);
    if (basisPoints !== committed) setText(null);
  }
  const invalid = text !== null && text !== "" && !parseAllocationPercentText(text).ok;

  return (
    <div className="relative w-[4.75rem] shrink-0">
      <input
        type="text"
        inputMode="decimal"
        data-split-input=""
        aria-label={label}
        aria-invalid={invalid || undefined}
        value={text ?? percentLabel(basisPoints)}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => {
          const raw = event.target.value;
          setText(raw);
          const parsed = raw === "" ? { ok: true as const, value: 0 } : parseAllocationPercentText(raw);
          if (!parsed.ok) return;
          setCommitted(parsed.value);
          onChange(parsed.value);
        }}
        onBlur={() => setText(null)}
        className="h-11 w-full min-w-0 rounded-control border border-input bg-background pr-6 pl-2 text-right text-base leading-6 tabular-nums outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive fine-only:text-sm"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-base leading-6 text-muted-foreground fine-only:text-sm"
      >
        %
      </span>
    </div>
  );
}

/** "+15%" / "+62,50": what "Completar" hands over, next to the field it fills. */
function completionText(mode: DivisionMethod, extra: number): string {
  return mode === "percentage" ? `+${percentLabel(extra)}%` : `+${formatBRL(extra).replace("R$\u00a0", "")}`;
}

export interface SplitShareRowProps {
  person: SplitPerson;
  mode: Exclude<DivisionMethod, "equal">;
  selected: boolean;
  basisPoints: number;
  cents: number;
  /** What "Completar" would add to this person, or 0. */
  extra: number;
  shareVerb: string;
  onToggle: () => void;
  onShareChange: (value: number, gesture?: ShareGesture) => void;
  onComplete: () => void;
}

/** One person's part, typed as a percentage or as an amount. */
export function SplitShareRow({
  person,
  mode,
  selected,
  basisPoints,
  cents,
  extra,
  shareVerb,
  onToggle,
  onShareChange,
  onComplete,
}: SplitShareRowProps) {
  return (
    <li>
      <div className="flex min-h-12 items-center justify-end gap-x-2 @max-3xs:flex-wrap @max-3xs:pb-1">
        <button
          type="button"
          aria-pressed={selected}
          onClick={() => {
            haptics.selectionChanged();
            onToggle();
          }}
          className={cn(
            "flex min-h-12 min-w-0 flex-1 items-center gap-2.5 rounded-control text-left outline-none focus-visible:bg-muted/60 @max-3xs:max-w-full @max-3xs:min-w-auto @max-[10rem]:gap-1.5",
            selected && mode === "percentage" && "@max-[14rem]:basis-full",
            selected && mode === "fixed" && "@max-3xs:basis-full",
          )}
        >
          <SelectionMark selected={selected} />
          {person.isGuest ? (
            <GuestAvatar id={person.id} name={person.name} size="sm" />
          ) : (
            <UserAvatar
              id={person.id}
              name={person.name}
              avatarUrl={person.avatarUrl}
              size="sm"
              mark={person.joining ? "joining" : undefined}
            />
          )}
          <span
            className="min-w-0 truncate text-sm font-semibold @max-3xs:wrap-break-word @max-3xs:whitespace-normal"
            title={person.name}
          >
            {person.label}
          </span>
          {person.joining && <span className="sr-only">, {JOINING_TEXT}</span>}
        </button>
        {extra > 0 && (
          <PillButton
            tone="primary"
            aria-label={`Completar: ${person.name} fica com o que falta (${completionText(mode, extra)})`}
            onClick={() => {
              haptics.selectionChanged();
              onComplete();
            }}
            className="duration-150 animate-in fade-in zoom-in-95 motion-reduce:animate-none"
          >
            {completionText(mode, extra)}
          </PillButton>
        )}
        {selected && mode === "percentage" && (
          <PercentInput
            basisPoints={basisPoints}
            onChange={onShareChange}
            label={`Percentual que ${person.name} ${shareVerb}`}
          />
        )}
        {selected && mode === "fixed" && (
          <div className="relative w-[6.75rem] shrink-0">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-base leading-6 text-muted-foreground fine-only:text-sm"
            >
              R$
            </span>
            <CurrencyInput
              data-split-input=""
              valueCents={cents}
              onChangeCents={onShareChange}
              aria-label={`Valor que ${person.name} ${shareVerb}`}
              className="w-full rounded-control bg-background pr-2 pl-8 text-right"
            />
          </div>
        )}
      </div>
      {selected && mode === "percentage" && (
        <div className="-mt-1.5 flex items-center justify-end gap-x-2 pl-[1.875rem] @max-3xs:flex-wrap @max-3xs:pl-0">
          <div className="flex min-w-28 flex-1">
            <ShareSlider
              basisPoints={basisPoints}
              onChange={onShareChange}
              label={`Ajustar o percentual que ${person.name} ${shareVerb}`}
              valueText={`${percentLabel(basisPoints)}%, ${formatBRL(cents)}`}
            />
          </div>
          <span className="min-w-[4.75rem] shrink-0 text-right text-xs text-muted-foreground tabular-nums">
            {formatBRL(cents)}
          </span>
        </div>
      )}
    </li>
  );
}
