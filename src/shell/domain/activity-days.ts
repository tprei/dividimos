import type { GroupEvent } from "@/conversations/domain/message";
import { type EventRow, eventRows } from "@/conversations/domain/timeline";
import { dayLabel } from "@/shared/kernel/dates";

export interface ActivityGroup {
  groupId: string;
  rows: EventRow[];
}

export interface ActivityDay {
  label: string;
  groups: ActivityGroup[];
}

/** Newest first: each day's events under their group, the group that moved last on top. */
export function activityDays(events: readonly GroupEvent[], today: Date): ActivityDay[] {
  const days = new Map<string, Map<string, GroupEvent[]>>();
  for (const event of events) {
    const day = new Date(event.createdAt).toDateString();
    const groups = days.get(day) ?? new Map<string, GroupEvent[]>();
    days.set(day, groups.set(event.groupId, [...(groups.get(event.groupId) ?? []), event]));
  }
  return [...days].map(([day, groups]) => ({
    label: dayLabel(new Date(day), today),
    groups: [...groups].map(([groupId, inGroup]) => ({ groupId, rows: eventRows(inGroup) })),
  }));
}
