import { decodeLedgerEvents } from "@/conversations/infrastructure/event-wire";
import { useAppStore } from "@/store/app-store";
import type { GroupEvent, LedgerEvent } from "@/conversations/domain/message";
import { rpc } from "@/shared/backend/rpc";
import { contentsWhileLocked, eventContext, storedEvents } from "@/conversations/application/open-events";
import { currentViewerId } from "@/ledger/application/ready-ledger";
import { isAcceptedMember } from "@/groups/domain/membership";
import { ACTIVITY_READ_KEY, beginRead, trackedRead } from "@/store/read-status";

const EVENT_PAGE_SIZE = 50;

async function storeEvents(events: readonly LedgerEvent[]): Promise<GroupEvent[]> {
  const viewerId = await currentViewerId();
  const { groups } = useAppStore.getState();
  const groupIds = new Set(events.flatMap(({ groupId, ledgerPosition }) =>
    ledgerPosition !== null && isAcceptedMember(groups[groupId]?.members, viewerId) ? [groupId] : []));
  const contexts = new Map(await Promise.all(
    [...groupIds].map(async (groupId) => [groupId, await eventContext(viewerId, groupId, events, contentsWhileLocked)] as const),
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
