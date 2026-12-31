"use client";

import { useEffect, useState } from "react";
import { AvatarStack } from "@/people/ui/avatar-stack";
import { Money, type MoneyProps } from "@/shared/ui/money";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import type { AmountExplanation, AmountOperand } from "@/expenses/domain/amount-explanation";
import { formatBRL } from "@/shared/kernel/cents";
import { cn } from "@/shared/ui/cn";

export interface ComputedAmountPerson {
  displayName: string;
  avatarUrl: string | null;
  isGuest?: boolean;
  isViewer?: boolean;
}

type AmountSize = NonNullable<MoneyProps["size"]>;

export interface ComputedAmountProps {
  cents: number;
  explanation: AmountExplanation;
  label: string;
  size?: AmountSize;
  people?: ReadonlyMap<string, ComputedAmountPerson>;
  className?: string;
}

export interface AmountPopoverProps {
  cents: number;
  explanation: AmountExplanation;
  label: string;
  people?: ReadonlyMap<string, ComputedAmountPerson>;
  trigger: React.ReactElement;
  canOpen?: boolean;
  children?: React.ReactNode;
}

export const computedAmountUnderline =
  "rounded-tight text-foreground underline decoration-muted-foreground/70 decoration-dotted decoration-[1.5px] underline-offset-[5px]";

interface Sharer extends ComputedAmountPerson {
  id: string;
}

const HIT_BOX: Record<AmountSize, string> = {
  sm: "-my-3",
  md: "-my-2.5",
  lg: "-my-1.5",
  hero: "-my-0.5",
};

const OPERATORS: Record<AmountOperand["op"], { sign: string; spoken: string }> = {
  start: { sign: "", spoken: "" },
  add: { sign: "+", spoken: "mais " },
  subtract: { sign: "−", spoken: "menos " },
  divide: { sign: "÷", spoken: "dividido entre " },
  multiply: { sign: "×", spoken: "vezes " },
};

const FLASH_MS = 1600;

const nameList = new Intl.ListFormat("pt-BR", { style: "long", type: "conjunction" });

export function amountText(cents: number): string {
  return formatBRL(cents).replace("\u00a0", " ");
}

function sharersOf(operand: AmountOperand, people: ReadonlyMap<string, ComputedAmountPerson> | undefined): Sharer[] {
  if (!operand.people || !people) return [];
  const found: Sharer[] = [];
  for (const id of operand.people) {
    const person = people.get(id);
    if (person) found.push({ id, ...person });
  }
  return [...found.filter((person) => !person.isViewer), ...found.filter((person) => person.isViewer)];
}

function sharerNames(sharers: readonly Sharer[]): string {
  return nameList.format(
    sharers.map((person, index) => {
      if (!person.isViewer) return person.displayName;
      return index === 0 ? "Você" : "você";
    }),
  );
}

function OperandRow({
  operand,
  people,
}: {
  operand: AmountOperand;
  people: ReadonlyMap<string, ComputedAmountPerson> | undefined;
}) {
  const { sign, spoken } = OPERATORS[operand.op];
  const sharers = sharersOf(operand, people);
  return (
    <div className="contents">
      <dt className="col-span-2 grid grid-cols-subgrid items-baseline">
        <span aria-hidden="true" className="text-center font-bold text-muted-foreground">
          {sign}
        </span>
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="break-words">
            {spoken && <span className="sr-only">{spoken}</span>}
            {operand.label}
          </span>
          {sharers.length > 0 && (
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
              <div aria-hidden="true">
                <AvatarStack
                  people={sharers.map(({ id, displayName, avatarUrl, isGuest }) => ({
                    id,
                    name: displayName,
                    avatarUrl,
                    isGuest,
                  }))}
                  surface="card"
                />
              </div>
              <span className="min-w-0 flex-1 basis-20 break-words">{sharerNames(sharers)}</span>
            </div>
          )}
        </div>
      </dt>
      <dd className="text-right whitespace-nowrap tabular-nums">
        {operand.cents !== undefined && (
          <Money cents={operand.cents} size="sm" className="font-normal tracking-normal" />
        )}
      </dd>
    </div>
  );
}

function Calculation({ explanation, label, people }: Pick<AmountPopoverProps, "explanation" | "label" | "people">) {
  return (
    <dl className="grid grid-cols-[1rem_minmax(0,1fr)_auto] gap-x-2 gap-y-2">
      {explanation.operands.map((operand, index) => (
        <OperandRow key={`${operand.op}-${index}`} operand={operand} people={people} />
      ))}
      <div className="col-span-3 mt-0.5 grid grid-cols-subgrid items-center border-t border-border pt-2.5">
        <dt className="col-span-2 grid grid-cols-subgrid font-bold">
          <span aria-hidden="true" className="text-center text-muted-foreground">
            =
          </span>
          <span className="min-w-0 break-words">{label}</span>
        </dt>
        <dd className="text-right">
          <Money cents={explanation.resultCents} size="sm" className="font-bold" />
        </dd>
      </div>
    </dl>
  );
}

export function AmountPopover({
  cents,
  explanation,
  label,
  people,
  trigger,
  canOpen = true,
  children,
}: AmountPopoverProps) {
  const [open, setOpen] = useState(false);
  if (open && !canOpen) setOpen(false);
  const explained = explanation.operands.length > 0;
  return (
    <Popover open={open && canOpen} onOpenChange={(next) => setOpen(next && canOpen)}>
      <PopoverTrigger render={trigger} />
      <PopoverContent
        aria-label={explained ? `Cálculo de ${amountText(cents)}` : label}
        className="w-max max-w-[min(22rem,calc(var(--app-viewport-width)-24px))] min-w-60 text-sm"
      >
        {explained && <Calculation explanation={explanation} label={label} people={people} />}
        {children}
      </PopoverContent>
    </Popover>
  );
}

export function ComputedAmount(props: ComputedAmountProps) {
  if (props.explanation.operands.length === 0) {
    return <Money cents={props.cents} size={props.size} className={cn("font-bold", props.className)} />;
  }
  return <ExplainedAmount {...props} />;
}

function ExplainedAmount({ cents, explanation, label, size = "md", people, className }: ComputedAmountProps) {
  const [shownCents, setShownCents] = useState(cents);
  const [flashing, setFlashing] = useState(false);
  if (shownCents !== cents) {
    setShownCents(cents);
    setFlashing(true);
  }
  useEffect(() => {
    if (!flashing) return;
    const timer = window.setTimeout(() => setFlashing(false), FLASH_MS);
    return () => window.clearTimeout(timer);
  }, [flashing, shownCents]);

  return (
    <AmountPopover
      cents={cents}
      explanation={explanation}
      label={label}
      people={people}
      trigger={
        <button
          type="button"
          aria-label={`${amountText(cents)} ver cálculo`}
          className={cn("group/amount inline-flex h-11 items-center outline-none", HIT_BOX[size], className)}
        >
          <span
            className={cn(
              computedAmountUnderline,
              "transition-[background-color,box-shadow] duration-700 motion-reduce:transition-none",
              "group-hover/amount:bg-muted group-hover/amount:ring-4 group-hover/amount:ring-muted",
              "group-aria-expanded/amount:bg-muted group-aria-expanded/amount:ring-4 group-aria-expanded/amount:ring-muted",
              "group-focus-visible/amount:outline-2 group-focus-visible/amount:outline-offset-4 group-focus-visible/amount:outline-primary",
              flashing && "bg-primary/20 ring-4 ring-primary/20 duration-150",
            )}
          >
            <Money cents={cents} size={size} className="font-bold" />
          </span>
        </button>
      }
    />
  );
}
