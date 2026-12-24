"use client";

import { useState } from "react";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { Money } from "@/shared/ui/money";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Button } from "@/shared/ui/button";
import { CurrencyInput } from "@/shared/ui/currency-input";
import { PillButton } from "@/shared/ui/pill-button";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import { SelectionMark } from "@/shared/ui/selection-mark";
import { cn } from "@/shared/ui/cn";
import { haptics } from "@/shared/device/haptics";
import { formatBRL } from "@/shared/kernel/cents";
import { parseAllocationPercentText } from "@/shared/kernel/decimal-text";
import { percentText } from "@/expenses/domain/item-division";
import { ShareSlider, type ShareGesture } from "./share-slider";
import type { DivisionMethod } from "@/ledger/domain/expense-record";

export interface SplitPerson {
  id: string;
  /** Already disambiguated display label. */
  label: string;
  /** Full name for accessible labels. */
  name: string;
  avatarUrl: string | null;
  isGuest: boolean;
}

export interface SplitEditorProps {
  /** Names the group of rows for assistive tech, e.g. "Quem consumiu". */
  label: string;
  people: readonly SplitPerson[];
  mode: DivisionMethod;
  onModeChange: (mode: DivisionMethod) => void;
  included: readonly string[];
  onToggle: (id: string) => void;
  basisPointsById: Readonly<Record<string, number>>;
  centsById: Readonly<Record<string, number>>;
  onShareChange: (id: string, value: number, gesture?: ShareGesture) => void;
  /** Per person, what "Completar" would add (basis points or centavos); absent when nothing. */
  completable: Readonly<Record<string, number>>;
  /** Gives the person everything nobody else was given by hand. */
  onComplete: (id: string) => void;
  /** Shown only while someone's share was typed by hand. */
  onSplitEvenly: (() => void) | null;
  /** Text when nobody is included, e.g. "Escolha quem pagou." */
  emptyText: string;
  /** Verb for accessible labels: "consumiu" / "pagou". */
  shareVerb: string;
  /** Total minus what the shares add up to; shown only when nonzero. */
  remainderCents: number;
}

const MODE_OPTIONS = [
  { value: "equal", label: "Igual" },
  { value: "percentage", label: "%" },
  { value: "fixed", label: "Valores" },
] as const;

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
      <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-base leading-6 text-muted-foreground fine-only:text-sm">%</span>
    </div>
  );
}

/** "+15%" / "+62,50": what "Completar" hands over, next to the field it fills. */
function completionText(mode: DivisionMethod, extra: number): string {
  return mode === "percentage" ? `+${percentLabel(extra)}%` : `+${formatBRL(extra).replace("R$\u00a0", "")}`;
}

export function SplitEditor({
  label,
  people,
  mode,
  onModeChange,
  included,
  onToggle,
  basisPointsById,
  centsById,
  onShareChange,
  completable,
  onComplete,
  onSplitEvenly,
  emptyText,
  shareVerb,
  remainderCents,
}: SplitEditorProps) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2 split-typing:hidden">
        <SegmentedControl
          aria-label={`Como dividir: ${label}`}
          value={mode}
          options={MODE_OPTIONS}
          onChange={(value) => {
            const next = MODE_OPTIONS.find((option) => option.value === value);
            if (next) onModeChange(next.value);
          }}
          className="flex-1"
        />
        {onSplitEvenly && (
          <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={() => { haptics.selectionChanged(); onSplitEvenly(); }}>
            Dividir igual
          </Button>
        )}
      </div>
      <ul aria-label={label} className="@container divide-y divide-border overflow-hidden rounded-panel border border-border bg-card">
        {people.map((person) => {
          const selected = included.includes(person.id);
          const cents = centsById[person.id] ?? 0;
          const basisPoints = basisPointsById[person.id] ?? 0;
          const extra = selected && mode !== "equal" ? (completable[person.id] ?? 0) : 0;
          return (
            <li key={person.id}>
              <div className="flex min-h-12 items-center justify-end gap-x-2 pr-2 @max-3xs:flex-wrap @max-3xs:pb-1">
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    haptics.selectionChanged();
                    onToggle(person.id);
                  }}
                  className={cn(
                    "flex min-h-12 min-w-0 flex-1 items-center gap-2.5 pl-3 text-left outline-none focus-visible:bg-muted/60 @max-3xs:max-w-full @max-3xs:min-w-auto @max-[10rem]:gap-1.5 @max-[10rem]:pl-2",
                    selected && mode === "percentage" && "@max-[14rem]:basis-full",
                    selected && mode === "fixed" && "@max-3xs:basis-full",
                  )}
                >
                  <SelectionMark selected={selected} />
                  {person.isGuest ? (
                    <GuestAvatar id={person.id} name={person.name} size="sm" />
                  ) : (
                    <UserAvatar id={person.id} name={person.name} avatarUrl={person.avatarUrl} size="sm" />
                  )}
                  <span className="min-w-0 truncate text-sm font-semibold @max-3xs:wrap-break-word @max-3xs:whitespace-normal" title={person.name}>
                    {person.label}
                  </span>
                </button>
                {extra > 0 && (
                  <PillButton
                    tone="primary"
                    aria-label={`Completar: ${person.name} fica com o que falta (${completionText(mode, extra)})`}
                    onClick={() => {
                      haptics.selectionChanged();
                      onComplete(person.id);
                    }}
                    className="duration-150 animate-in fade-in zoom-in-95 motion-reduce:animate-none"
                  >
                    {completionText(mode, extra)}
                  </PillButton>
                )}
                {selected && mode === "equal" && (
                  <Money cents={cents} className="shrink-0 text-sm" />
                )}
                {selected && mode === "percentage" && (
                  <PercentInput
                    basisPoints={basisPoints}
                    onChange={(value) => onShareChange(person.id, value)}
                    label={`Percentual que ${person.name} ${shareVerb}`}
                  />
                )}
                {selected && mode === "fixed" && (
                  <div className="relative w-[6.75rem] shrink-0">
                    <span aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-base leading-6 text-muted-foreground fine-only:text-sm">R$</span>
                    <CurrencyInput
                      data-split-input=""
                      valueCents={cents}
                      onChangeCents={(value) => onShareChange(person.id, value)}
                      aria-label={`Valor que ${person.name} ${shareVerb}`}
                      className="w-full rounded-control bg-background pr-2 pl-8 text-right"
                    />
                  </div>
                )}
              </div>
              {selected && mode === "percentage" && (
                <div className="-mt-1.5 flex items-center justify-end gap-x-2 pr-2 pl-[2.625rem] @max-3xs:flex-wrap @max-3xs:pl-3">
                  <div className="flex min-w-28 flex-1">
                    <ShareSlider
                      basisPoints={basisPoints}
                      onChange={(value, gesture) => onShareChange(person.id, value, gesture)}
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
        })}
      </ul>
      {included.length === 0 ? (
        <p role="status" className="px-1 text-xs text-muted-foreground">{emptyText}</p>
      ) : remainderCents !== 0 ? (
        <p role="status" className="px-1 text-xs font-semibold text-destructive-text">
          {remainderCents > 0 ? `Faltam ${formatBRL(remainderCents)}` : `Sobram ${formatBRL(-remainderCents)}`}
        </p>
      ) : null}
    </div>
  );
}
