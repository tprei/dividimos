import { decodeLedgerEvents } from "@/conversations/infrastructure/event-wire";
import type { GroupLedgerState } from "@/lib/ledger/facts/fold";
import type { ContentVersions } from "@/lib/ledger/facts/projection";
import { useAppStore } from "@/stores/app-store";
import type { GroupEvent, LedgerEvent } from "@/conversations/domain/message";
import { rpc } from "./client";
import { LedgerError } from "./errors";
import { storeEventOf } from "./ledger-projection";
import { syncGroupLedger, type ExpenseVersionRef } from "./ledger-read";
import { acceptedIn, contentsFor, currentViewerId } from "./ledger-read-context";
import { ACTIVITY_READ_KEY, beginRead, trackedRead } from "./read-attempt";

const EVENT_PAGE_SIZE = 50;

export type EventContext = { state: GroupLedgerState; contents: ContentVersions };

export async function eventContext(
  groupId: string,
  events: readonly LedgerEvent[],
  open: (groupId: string, refs: readonly ExpenseVersionRef[]) => Promise<ContentVersions>,
): Promise<EventContext> {
  const { state } = await syncGroupLedger(groupId);
  const heads = new Map<string, number>();
  for (const event of events) {
    if (event.groupId !== groupId || event.expenseId === null) continue;
    const current = state.expenses.get(event.expenseId)?.current;
    if (current) heads.set(event.expenseId, current.versionNo);
  }
  const refs = [...heads].map(([expenseId, versionNo]) => ({ expenseId, versionNo }));
  return { state, contents: await open(groupId, refs) };
}

export async function contentsWhileLocked(
  groupId: string,
  refs: readonly ExpenseVersionRef[],
): Promise<ContentVersions> {
  try {
    return await contentsFor(groupId, refs);
  } catch (error) {
    if (error instanceof LedgerError && error.code === "group_locked") return new Map();
    throw error;
  }
}

export function storedEvents(
  events: readonly LedgerEvent[],
  contexts: ReadonlyMap<string, EventContext>,
): GroupEvent[] {
  return events.flatMap((event) => {
    const context = contexts.get(event.groupId);
    const stored = storeEventOf({ event, state: context?.state ?? null, contents: context?.contents ?? new Map() });
    return stored === null ? [] : [stored];
  });
}

async function storeEvents(events: readonly LedgerEvent[]): Promise<GroupEvent[]> {
  const viewerId = await currentViewerId();
  const { groups } = useAppStore.getState();
  const groupIds = new Set(events.flatMap(({ groupId, ledgerPosition }) =>
    ledgerPosition !== null && acceptedIn(groups[groupId]?.members, viewerId) ? [groupId] : []));
  const contexts = new Map(await Promise.all(
    [...groupIds].map(async (groupId) => [groupId, await eventContext(groupId, events, contentsWhileLocked)] as const),
  ));
  return storedEvents(events, contexts);
}

export async function loadActivity(before?: number): Promise<void> {
  const attempt = beginRead(ACTIVITY_READ_KEY);
  await trackedRead(
    ACTIVITY_READ_KEY,
    attempt,
    async () => {
      const events = await rpc(
        "get_ledger_activity",
        { p_before_id: before ?? Number.MAX_SAFE_INTEGER, p_limit: EVENT_PAGE_SIZE },
        decodeLedgerEvents,
      );
      return {
        items: await storeEvents(events),
        complete: events.length < EVENT_PAGE_SIZE,
        oldestWireId: events.at(-1)?.id ?? null,
      };
    },
    (page) => useAppStore.getState().applyActivity(page),
  );
}
