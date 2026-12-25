import type { GroupEvent } from "@/conversations/domain/message";
import { selectDisplayedArchivedGroupIds } from "@/groups/application/money-read";
import { newestEventId } from "@/shell/domain/unread-activity";
import type { AppState } from "@/store/app-store";

interface ActivityEventsCache {
  items: GroupEvent[];
  hidden: ReadonlySet<string>;
  visible: GroupEvent[];
}

let activityEventsCache: ActivityEventsCache | null = null;

/** The newest event the groups know about when the last read of the newest page came before it. */
export function selectMissedEventId(state: AppState): number | null {
  const { readThrough } = state.activity;
  const newest = newestEventId(state.groups);
  return readThrough !== undefined && newest > readThrough ? newest : null;
}

export function selectVisibleActivityEvents(state: AppState): GroupEvent[] {
  const cache = activityEventsCache;
  const hidden = selectDisplayedArchivedGroupIds(state);
  if (
    cache !== null &&
    cache.items === state.activity.items &&
    cache.hidden === hidden
  ) {
    return cache.visible;
  }
  const visible = state.activity.items.filter((event) => !hidden.has(event.groupId));
  activityEventsCache = { items: state.activity.items, hidden, visible };
  return visible;
}
