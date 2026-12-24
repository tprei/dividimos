"use client";

import * as React from "react";
import { useReducedMotion } from "framer-motion";

import { haptics } from "@/shared/device/haptics";
import { buildDateShortcuts, toIsoDate } from "@/shared/ui/date-shortcuts";
import {
  buildWeeks,
  initialView,
  inView,
  monthHasEnabledDay,
  shiftIso,
  shiftView,
} from "@/shared/ui/date-field-calendar";
import type { CalendarView } from "@/shared/ui/date-field-calendar";

interface DateFieldCalendarOptions {
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  gridRef: React.RefObject<HTMLDivElement | null>;
}

export function useDateFieldCalendar({ value, onChange, min, max, gridRef }: DateFieldCalendarOptions) {
  const [open, setOpen] = React.useState(false);
  const [view, setView] = React.useState<CalendarView>(() => initialView(value));
  const [focusRequest, setFocusRequest] = React.useState<{ iso: string; seq: number } | null>(null);
  const [monthDirection, setMonthDirection] = React.useState(1);
  const reduceMotion = useReducedMotion();
  const seqRef = React.useRef(0);
  const titleId = React.useId();

  const today = toIsoDate(new Date());
  const isDayDisabled = (iso: string) =>
    (min !== undefined && iso < min) || (max !== undefined && iso > max);
  const shortcuts = buildDateShortcuts(today).filter((shortcut) => !isDayDisabled(shortcut.iso));

  const focusIsoFor = (targetView: CalendarView): string | null => {
    if (!isDayDisabled(value) && inView(value, targetView)) return value;
    if (!isDayDisabled(today) && inView(today, targetView)) return today;
    for (const week of buildWeeks(targetView, isDayDisabled)) {
      for (const cell of week) {
        if (!cell.disabled && !cell.adjacent) return cell.iso;
      }
    }
    return null;
  };

  const weeks = buildWeeks(view, isDayDisabled);
  const rovingIso = focusRequest?.iso ?? focusIsoFor(view);
  const canGoPrev = monthHasEnabledDay(shiftView(view, -1), isDayDisabled);
  const canGoNext = monthHasEnabledDay(shiftView(view, 1), isDayDisabled);

  const requestFocus = (iso: string) => {
    seqRef.current += 1;
    setFocusRequest({ iso, seq: seqRef.current });
  };

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) {
      const targetView = initialView(value);
      setView(targetView);
      const target = focusIsoFor(targetView);
      if (target) requestFocus(target);
    }
  };

  const shiftMonth = (months: number) => {
    const targetView = shiftView(view, months);
    setMonthDirection(months >= 0 ? 1 : -1);
    setView(targetView);
    const target = focusIsoFor(targetView);
    if (target) requestFocus(target);
  };

  const pick = (iso: string) => {
    haptics.selectionChanged();
    onChange(iso);
    setOpen(false);
  };

  const handleGridKeyDown = (event: React.KeyboardEvent) => {
    const deltas: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    const delta = deltas[event.key];
    if (delta === undefined) return;
    event.preventDefault();
    const startIso = focusRequest?.iso ?? focusIsoFor(view) ?? today;
    let cursor = startIso;
    let next: string | null = null;
    for (let step = 0; step < 366; step += 1) {
      cursor = shiftIso(cursor, delta);
      if (!isDayDisabled(cursor)) {
        next = cursor;
        break;
      }
    }
    if (!next) return;
    // Six rows always span three months, so a day already on screen must not flip the page.
    const onGrid = next >= weeks[0][0].iso && next <= weeks[5][6].iso;
    if (!onGrid) {
      setMonthDirection(delta >= 0 ? 1 : -1);
      setView(initialView(next));
    }
    requestFocus(next);
  };

  React.useEffect(() => {
    if (!open || !focusRequest) return;
    const monthGrid = gridRef.current?.querySelector<HTMLElement>(
      `[data-month="${view.year}-${view.month}"]`,
    );
    const button = monthGrid?.querySelector<HTMLButtonElement>(`[data-iso="${focusRequest.iso}"]`);
    button?.focus();
  }, [open, focusRequest, view, gridRef]);

  const monthKey = `${view.year}-${view.month}`;

  return {
    open,
    view,
    today,
    shortcuts,
    weeks,
    rovingIso,
    canGoPrev,
    canGoNext,
    monthKey,
    monthDirection,
    reduceMotion,
    titleId,
    handleOpenChange,
    shiftMonth,
    pick,
    handleGridKeyDown,
  };
}
