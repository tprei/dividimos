import type { GroupEvent } from "@/conversations/domain/message";

export type ActivityDay = { label: string; events: GroupEvent[] };

function dayLabel(date: Date, today: Date): string {
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Hoje";
  if (date.toDateString() === yesterday.toDateString()) return "Ontem";
  const sameYear = date.getFullYear() === today.getFullYear();
  return date.toLocaleDateString("pt-BR", {
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

export function groupByDay(events: readonly GroupEvent[], today: Date): ActivityDay[] {
  const days = new Map<string, ActivityDay>();
  for (const event of events) {
    const date = new Date(event.createdAt);
    const key = date.toDateString();
    const day = days.get(key);
    if (day) day.events.push(event);
    else days.set(key, { label: dayLabel(date, today), events: [event] });
  }
  return Array.from(days.values());
}
