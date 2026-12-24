"use client";

import * as React from "react";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { motion } from "framer-motion";

import { friendlyDateLabel } from "@/shared/ui/date-shortcuts";
import { formatDisplayDate, parseIso } from "@/shared/ui/date-field-calendar";
import { useDateFieldCalendar } from "@/shared/ui/use-date-field-calendar";
import { cn } from "@/shared/ui/cn";
import { Button } from "@/shared/ui/button";
import { ChoiceChip } from "@/shared/ui/choice-chip";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";

export interface DateFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  id?: string;
  max?: string;
  min?: string;
  /**
   * "chip": a pill that sits beside date shortcuts; it reads "Outro dia"
   * while a shortcut holds the value, and fills with the day otherwise.
   * "inline": just the day, for a date that is usually right already.
   */
  variant?: "field" | "chip" | "inline";
}

const TRIGGER_CLASSES = {
  field:
    "flex h-11 w-full min-w-0 items-center rounded-control border border-input bg-card px-3 text-left text-base tabular-nums transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-50 fine-only:text-sm",
  chip: "inline-flex h-11 items-center gap-1.5 rounded-full border px-4 text-sm font-semibold whitespace-nowrap transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:scale-[0.97] motion-reduce:active:scale-100",
  inline:
    "inline-flex min-h-11 items-center gap-2 rounded-control px-2 text-sm font-medium transition-colors outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 [&>svg]:text-muted-foreground",
} as const;

const MONTH_NAMES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
] as const;

const WEEKDAY_LETTERS = ["D", "S", "T", "Q", "Q", "S", "S"] as const;

const WEEKDAY_NAMES = [
  "domingo",
  "segunda",
  "terça",
  "quarta",
  "quinta",
  "sexta",
  "sábado",
] as const;

/** One visual state per day: fill beats the today ring beats the mutes. */
function dayCellClass(state: {
  selected: boolean;
  isToday: boolean;
  adjacent: boolean;
  weekend: boolean;
}): string {
  if (state.selected) return "bg-primary font-bold text-primary-foreground hover:bg-primary/80";
  if (state.isToday) return "ring-2 ring-primary text-primary-text";
  if (state.adjacent) return "text-muted-foreground/50";
  if (state.weekend) return "text-muted-foreground";
  return "text-foreground";
}

export function DateField(props: DateFieldProps): React.JSX.Element {
  const { label, value, onChange, id, max, min, variant = "field" } = props;
  const gridRef = React.useRef<HTMLDivElement | null>(null);
  const calendar = useDateFieldCalendar({ value, onChange, min, max, gridRef });
  const displayValue = formatDisplayDate(value);
  const onShortcut = calendar.shortcuts.some((shortcut) => shortcut.iso === value);
  let triggerText = friendlyDateLabel(value, calendar.today);
  if (variant === "field") triggerText = displayValue;
  else if (variant === "chip" && onShortcut) triggerText = "Outro dia";

  return (
    <Dialog open={calendar.open} onOpenChange={calendar.handleOpenChange}>
      <DialogTrigger
        id={id}
        data-slot="date-field-trigger"
        aria-label={label}
        className={cn(
          TRIGGER_CLASSES[variant],
          variant === "chip" &&
            (onShortcut
              ? "border-dashed border-border bg-card text-foreground hover:border-primary/50"
              : "border-primary bg-primary text-primary-foreground"),
        )}
      >
        {variant !== "field" && <CalendarDays className="size-4 shrink-0" aria-hidden="true" />}
        {triggerText}
        {variant === "inline" && <ChevronDown className="size-4 shrink-0" aria-hidden="true" />}
      </DialogTrigger>
      <DialogContent
        showCloseButton={false}
        initialFocus={() =>
          gridRef.current?.querySelector<HTMLButtonElement>('[data-iso][tabindex="0"]') ??
          true
        }
        className="w-82 max-w-[calc(100%-1rem)] gap-0 overflow-hidden p-0"
      >
        <div className="gradient-mesh border-b border-primary/20 bg-primary/15 px-1 pt-1 pb-3 dark:bg-primary/10">
          <div className="flex items-center justify-between gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Mês anterior"
              disabled={!calendar.canGoPrev}
              onClick={() => calendar.shiftMonth(-1)}
            >
              <ChevronLeft />
            </Button>
            <DialogTitle
              id={calendar.titleId}
              className="flex-1 text-center text-base font-bold first-letter:uppercase"
            >
              {MONTH_NAMES[calendar.view.month]} de {calendar.view.year}
            </DialogTitle>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Próximo mês"
              disabled={!calendar.canGoNext}
              onClick={() => calendar.shiftMonth(1)}
            >
              <ChevronRight />
            </Button>
          </div>
          <div role="group" aria-label="Atalhos de data" className="flex gap-1.5 px-1.5 pt-1 large-text:flex-wrap large-text:gap-y-0">
            {calendar.shortcuts.map((shortcut) => (
              <ChoiceChip
                key={shortcut.label}
                size="sm"
                selected={shortcut.iso === value}
                onClick={() => calendar.pick(shortcut.iso)}
                className="flex-auto"
              >
                {shortcut.label}
              </ChoiceChip>
            ))}
          </div>
        </div>
        <div
          ref={gridRef}
          role="grid"
          aria-labelledby={calendar.titleId}
          className="p-2"
        >
          <div role="row" className="grid grid-cols-7">
            {WEEKDAY_LETTERS.map((letter, index) => (
              <div
                key={letter + String(index)}
                role="columnheader"
                aria-label={WEEKDAY_NAMES[index]}
                className={cn(
                  "flex h-7 items-center justify-center text-xs font-semibold",
                  index === 0 || index === 6 ? "text-primary-text/70" : "text-muted-foreground",
                )}
              >
                {letter}
              </div>
            ))}
          </div>
          <motion.div
            key={calendar.monthKey}
            data-month={calendar.monthKey}
            initial={calendar.reduceMotion ? { opacity: 0 } : { opacity: 0, x: 12 * calendar.monthDirection }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
          >
            {calendar.weeks.map((week) => (
              <div key={week[0].iso} role="row" className="grid grid-cols-7">
                {week.map((cell, dayIndex) => {
                  const cellDate = parseIso(cell.iso);
                  const isWeekend = dayIndex === 0 || dayIndex === 6;
                  const selected = cell.iso === value;
                  return (
                    <div
                      key={cell.iso}
                      role="gridcell"
                      aria-selected={selected}
                      className="flex justify-center"
                    >
                      <button
                        type="button"
                        data-iso={cell.iso}
                        tabIndex={cell.iso === calendar.rovingIso ? 0 : -1}
                        aria-label={
                          cellDate
                            ? `${cell.dayNumber} de ${MONTH_NAMES[cellDate.month]} de ${cellDate.year}`
                            : cell.iso
                        }
                        aria-current={cell.iso === calendar.today ? "date" : undefined}
                        disabled={cell.disabled}
                        onClick={() => calendar.pick(cell.iso)}
                        onKeyDown={calendar.handleGridKeyDown}
                        className={cn(
                          "inline-flex h-11 w-full min-w-11 large-text:min-w-0 items-center justify-center rounded-xl text-sm font-semibold transition-colors outline-none hover:bg-muted focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-40",
                          dayCellClass({ selected, isToday: cell.iso === calendar.today, adjacent: cell.adjacent, weekend: isWeekend }),
                        )}
                      >
                        {cell.dayNumber}
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </motion.div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
