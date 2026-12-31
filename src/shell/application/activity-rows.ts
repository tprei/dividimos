import type { GroupEvent } from "@/conversations/domain/message";
import { selectDisplayedArchivedGroupIds } from "@/groups/application/money-read";
import { newestEventId } from "@/shell/domain/unread-activity";
import { rememberLast } from "@/shared/kernel/remember-last";
import type { AppState } from "@/store/app-store";

/** The newest event the groups know about when the last read of the newest page came before it. */
export function selectMissedEventId(state: AppState): number | null {
  const { readThrough } = state.activity;
  const newest = newestEventId(state.groups);
  return readThrough !== undefined && newest > readThrough ? newest : null;
}

export const selectVisibleActivityEvents = rememberLast(
  (state: AppState) => [state.activity.items, selectDisplayedArchivedGroupIds(state)],
  (state): GroupEvent[] => {
    const hidden = selectDisplayedArchivedGroupIds(state);
    return state.activity.items.filter((event) => !hidden.has(event.groupId));
  },
);
