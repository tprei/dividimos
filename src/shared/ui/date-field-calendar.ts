import { toIsoDate } from "@/shared/ui/date-shortcuts";

export interface CalendarView {
  year: number;
  month: number;
}

interface IsoDate {
  year: number;
  month: number;
  day: number;
}

interface DayCell {
  iso: string;
  dayNumber: number;
  disabled: boolean;
  /** Day of the month before or after the one on view, shown muted. */
  adjacent: boolean;
}

export function parseIso(value: string): IsoDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const date = new Date(year, month, day);
  if (date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day) {
    return null;
  }
  return { year, month, day };
}

export function formatDisplayDate(value: string): string {
  const parts = parseIso(value);
  if (!parts) return value;
  return `${String(parts.day).padStart(2, "0")}/${String(parts.month + 1).padStart(2, "0")}/${String(parts.year).padStart(4, "0")}`;
}

export function shiftIso(value: string, days: number): string {
  const parts = parseIso(value);
  if (!parts) return value;
  return toIsoDate(new Date(parts.year, parts.month, parts.day + days));
}

export function initialView(value: string): CalendarView {
  const parts = parseIso(value);
  if (parts) return { year: parts.year, month: parts.month };
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() };
}

export function shiftView(view: CalendarView, months: number): CalendarView {
  const date = new Date(view.year, view.month + months, 1);
  return { year: date.getFullYear(), month: date.getMonth() };
}

function daysInMonth(view: CalendarView): number {
  return new Date(view.year, view.month + 1, 0).getDate();
}

export function inView(iso: string, view: CalendarView): boolean {
  const parts = parseIso(iso);
  if (!parts) return false;
  return parts.year === view.year && parts.month === view.month;
}

// Always six week rows: a month that fits in four must not make the dialog
// shorter, or the month arrows jump between taps.
export function buildWeeks(
  view: CalendarView,
  isDayDisabled: (iso: string) => boolean,
): Array<Array<DayCell>> {
  const start = new Date(view.year, view.month, 1 - new Date(view.year, view.month, 1).getDay());
  const weeks: Array<Array<DayCell>> = [];
  for (let week = 0; week < 6; week += 1) {
    const row: DayCell[] = [];
    for (let day = 0; day < 7; day += 1) {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + week * 7 + day);
      const iso = toIsoDate(date);
      row.push({
        iso,
        dayNumber: date.getDate(),
        disabled: isDayDisabled(iso),
        adjacent: date.getMonth() !== view.month,
      });
    }
    weeks.push(row);
  }
  return weeks;
}

export function monthHasEnabledDay(
  view: CalendarView,
  isDayDisabled: (iso: string) => boolean,
): boolean {
  for (let day = 1; day <= daysInMonth(view); day += 1) {
    if (!isDayDisabled(toIsoDate(new Date(view.year, view.month, day)))) return true;
  }
  return false;
}
