"use client";

import { CalendarDays } from "lucide-react";
import { formatBRL } from "@/shared/kernel/cents";
import { friendlyDateLabel, toIsoDate } from "@/shared/ui/date-shortcuts";
import { Money } from "@/shared/ui/money";

export interface BillHeadProps {
  title: string;
  occurredOn: string;
  totalCents: number;
  /** Goes back to change the answer. Without it the head only tells. */
  onOpen?: () => void;
  expanded?: boolean;
}

/** What and how much, folded into one line at the top of the bill card. */
export function BillHead({ title, occurredOn, totalCents, onOpen, expanded }: BillHeadProps) {
  const name = title.trim() || "Conta sem nome";
  const date = friendlyDateLabel(occurredOn, toIsoDate(new Date()));
  const content = (
    <>
      <span className="flex-1 basis-20">
        <span className="block text-lg leading-6 font-bold wrap-break-word">{name}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-sm leading-5 text-muted-foreground">
          <CalendarDays aria-hidden="true" className="size-4 shrink-0" />
          {date}
        </span>
      </span>
      <Money cents={totalCents} size="lg" />
    </>
  );
  const layout = "flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left";
  if (!onOpen) return <div className={layout}>{content}</div>;
  return (
    <button
      type="button"
      aria-expanded={expanded}
      aria-label={`Mudar ${name}, ${date}, ${formatBRL(totalCents)}`}
      onClick={onOpen}
      className={`${layout} rounded-2xl outline-none transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset`}
    >
      {content}
    </button>
  );
}
