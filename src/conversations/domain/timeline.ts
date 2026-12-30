import type { GroupEvent } from "@/conversations/domain/message";
import type { ChatMessage } from "@/groups/domain/message";

/** Events that share a row. All but membership events come alone. */
export type EventRow = [GroupEvent, ...GroupEvent[]];

export type TimelineEntry =
  | { kind: "message"; key: string; message: ChatMessage; startsRun: boolean }
  | { kind: "event"; key: string; events: EventRow };

/** What happened within a few minutes, under one time in the gutter. */
export interface TimelineBlock {
  key: string;
  at: string;
  startsDay: boolean;
  entries: TimelineEntry[];
}

const BLOCK_MS = 5 * 60 * 1000;

function rowKeyOf(event: GroupEvent): string | null {
  if (event.kind === "member_joined" || event.kind === "member_left") return event.kind;
  return event.kind === "member_invited" ? `${event.kind}:${event.actorId}` : null;
}

/** Folds neighbouring arrivals, departures and one person's invitations into a row each, in the order they began. */
export function eventRows(events: readonly GroupEvent[]): EventRow[] {
  const rows: EventRow[] = [];
  const open = new Map<string, EventRow>();
  for (const event of events) {
    if (event.kind === "member_joined") open.delete("member_left");
    if (event.kind === "member_left") open.delete("member_joined");
    const key = rowKeyOf(event);
    const row = key === null ? undefined : open.get(key);
    if (row) {
      row.push(event);
      continue;
    }
    const started: EventRow = [event];
    if (key === null) open.clear();
    else open.set(key, started);
    rows.push(started);
  }
  return rows;
}

function sameDay(a: string, b: string): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

type Item = { kind: "message"; at: string; message: ChatMessage } | { kind: "event"; at: string; event: GroupEvent };

function inOrder(messages: readonly ChatMessage[], events: readonly GroupEvent[]): Item[] {
  const items: Item[] = [
    ...events.map((event): Item => ({ kind: "event", at: event.createdAt, event })),
    ...messages.map((message): Item => ({ kind: "message", at: message.createdAt, message })),
  ];
  return items.sort((a, b) => {
    if (a.at === b.at) return 0;
    return a.at < b.at ? -1 : 1;
  });
}

function entriesOf(items: readonly Item[]): { at: string; entry: TimelineEntry }[] {
  const entries: { at: string; entry: TimelineEntry }[] = [];
  let neighbours: GroupEvent[] = [];
  const flush = () => {
    for (const row of eventRows(neighbours)) {
      entries.push({ at: row[0].createdAt, entry: { kind: "event", key: `event-${row[0].id}`, events: row } });
    }
    neighbours = [];
  };
  for (const item of items) {
    if (item.kind === "message") {
      flush();
      entries.push({
        at: item.at,
        entry: { kind: "message", key: item.message.id, message: item.message, startsRun: true },
      });
      continue;
    }
    if (neighbours.length > 0 && !sameDay(neighbours[0].createdAt, item.at)) flush();
    neighbours.push(item.event);
  }
  flush();
  return entries;
}

export function timelineBlocks(messages: readonly ChatMessage[], events: readonly GroupEvent[]): TimelineBlock[] {
  const blocks: TimelineBlock[] = [];
  for (const { at, entry } of entriesOf(inOrder(messages, events))) {
    const last = blocks.at(-1);
    const startsDay = last === undefined || !sameDay(last.at, at);
    if (last === undefined || startsDay || Date.parse(at) - Date.parse(last.at) > BLOCK_MS) {
      blocks.push({ key: `block-${entry.key}`, at, startsDay, entries: [entry] });
      continue;
    }
    const before = last.entries.at(-1);
    const continuesRun =
      entry.kind === "message" && before?.kind === "message" && before.message.senderId === entry.message.senderId;
    last.entries.push(continuesRun ? { ...entry, startsRun: false } : entry);
  }
  return blocks;
}

/** The events a chat hides while the group's keys are locked on this device. */
export function isFinancialEvent({ kind }: GroupEvent): boolean {
  return kind.startsWith("expense_") || kind.startsWith("settlement_") || kind === "assignment_room_opened";
}

export function onlyArrivals(events: readonly GroupEvent[]): boolean {
  return (
    events.some(({ kind }) => kind === "member_joined") &&
    events.every(({ kind }) => kind === "member_joined" || kind === "member_invited")
  );
}
