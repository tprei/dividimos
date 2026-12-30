import { decodeLedgerEvents } from "@/conversations/infrastructure/event-wire";
import { useAppStore } from "@/store/app-store";
import type { GroupEvent, LedgerEvent } from "@/conversations/domain/message";
import { rpc } from "@/shared/backend/rpc";
import { contentsWhileLocked, eventContext, storedEvents } from "@/conversations/application/open-events";
import { currentViewerId } from "@/ledger/application/ready-ledger";
import { isAcceptedMember } from "@/groups/domain/membership";
import { selectVisibleActivityEvents } from "@/shell/application/activity-rows";
import type { ActivityPage } from "@/shell/application/activity-slice";
import { newestEventId } from "@/shell/domain/unread-activity";
import { ACTIVITY_READ_KEY, OLDER_ACTIVITY_READ_KEY } from "@/store/read-keys";
import { beginRead, coalescedRead, trackedRead } from "@/store/read-status";

const EVENT_PAGE_SIZE = 50;

async function storeEvents(events: readonly LedgerEvent[]): Promise<GroupEvent[]> {
  const viewerId = await currentViewerId();
  const { groups } = useAppStore.getState();
  const groupIds = new Set(
    events.flatMap(({ groupId, ledgerPosition }) =>
      ledgerPosition !== null && isAcceptedMember(groups[groupId]?.members, viewerId) ? [groupId] : [],
    ),
  );
  const contexts = new Map(
    await Promise.all(
      [...groupIds].map(
        async (groupId) => [groupId, await eventContext(viewerId, groupId, events, contentsWhileLocked)] as const,
      ),
    ),
  );
  return storedEvents(events, contexts);
}

async function readPage(before: number): Promise<ActivityPage & { newestWireId: number }> {
  const events = await rpc(
    "get_ledger_activity",
    { p_before_id: before, p_limit: EVENT_PAGE_SIZE },
    decodeLedgerEvents,
  );
  return {
    items: await storeEvents(events),
    complete: events.length < EVENT_PAGE_SIZE,
    oldestWireId: events.at(-1)?.id ?? null,
    newestWireId: events[0]?.id ?? 0,
  };
}

async function readNewestPage(): Promise<void> {
  const attempt = beginRead(ACTIVITY_READ_KEY);
  const known = newestEventId(useAppStore.getState().groups);
  await trackedRead(
    ACTIVITY_READ_KEY,
    attempt,
    () => readPage(Number.MAX_SAFE_INTEGER),
    ({ newestWireId, ...page }) =>
      useAppStore.getState().applyActivity({ ...page, readThrough: Math.max(known, newestWireId) }),
  );
}

/** The page before an event; one the list no longer ends at is left out. */
async function readOlderPage(before: number): Promise<void> {
  const attempt = beginRead(OLDER_ACTIVITY_READ_KEY);
  await trackedRead(
    OLDER_ACTIVITY_READ_KEY,
    attempt,
    () => readPage(before),
    ({ items, complete, oldestWireId }) => {
      if (useAppStore.getState().activity.oldestId !== before) return;
      useAppStore.getState().applyActivity({ items, complete, oldestWireId });
    },
  );
}

/** Reads older pages until one shows something, because a whole page can belong to archived groups. */
async function readOlderPages(before: number): Promise<void> {
  const shown = selectVisibleActivityEvents(useAppStore.getState()).length;
  let cursor = before;
  for (;;) {
    await readOlderPage(cursor);
    const state = useAppStore.getState();
    const { oldestId, complete } = state.activity;
    const isDone = complete || oldestId === null || oldestId === cursor;
    if (isDone || selectVisibleActivityEvents(state).length > shown) return;
    cursor = oldestId;
  }
}

/** Reads the newest page, one read at a time, or what comes before an event. */
export function loadActivity(before?: number): Promise<void> {
  if (before !== undefined) return readOlderPages(before);
  return coalescedRead(ACTIVITY_READ_KEY, readNewestPage);
}
