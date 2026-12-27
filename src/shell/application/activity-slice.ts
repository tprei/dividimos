import type { GroupEvent } from "@/conversations/domain/message";
import { mergeActivity } from "@/shell/domain/activity";
import type { ResourceReadState } from "@/shared/kernel/read-state";

export interface ActivityState {
  activity: {
    items: GroupEvent[];
    oldestId: number | null;
    /** The server has no rows older than the ones held. */
    complete: boolean;
    /** How the last read of the newest page went; older pages never change it. */
    read: ResourceReadState;
    /** The newest event the last read of the newest page covered, absent until one succeeds. */
    readThrough?: number;
    /** Local-only read receipts for notification rows, pruned to the cached window. */
    readIds: number[];
    /** Local-only dismissed notification rows, pruned to the cached window. */
    dismissedIds: number[];
  };
  /** Newest activity each account has actually seen, keyed by account id. */
  activityViewedAt: Record<string, string>;
}

export const initialActivity: ActivityState = {
  activity: { items: [], oldestId: null, complete: false, read: { status: "idle" }, readIds: [], dismissedIds: [] },
  activityViewedAt: {},
};

export interface ActivityPage {
  items: GroupEvent[];
  complete: boolean;
  oldestWireId: number | null;
  /** Only the newest page has it. */
  readThrough?: number;
}

/**
 * Whether a page can join the held rows without leaving a hole. The newest
 * page leaves one when more events landed than fit in it, and when the viewer
 * entered a group since, whose older events belong between and below the held ones.
 */
function continuesHeldRows(
  held: ActivityState["activity"],
  { items, complete, oldestWireId, readThrough }: ActivityPage,
  viewerId: string | null,
): boolean {
  if (readThrough === undefined || held.readThrough === undefined || complete || oldestWireId === null) return true;
  const entered = items.some((event) =>
    (event.kind === "member_joined" || event.kind === "guest_claimed")
    && event.subjectUserId === viewerId
    && !held.items.some(({ id }) => id === event.id));
  return !entered && oldestWireId <= held.readThrough;
}

/**
 * Rows are published only from a successful read, so a failure can never
 * shrink the list or mark it complete. The list has no holes: a newest page
 * that does not continue it starts it over, and older pages load again. The
 * cursor follows the wire page, so rows a reader leaves out can never stall
 * paging.
 */
export function withActivityPage(
  state: ActivityState,
  page: ActivityPage,
  viewerId: string | null,
): Partial<ActivityState> {
  const { items, complete, oldestWireId, readThrough = state.activity.readThrough } = page;
  const held = continuesHeldRows(state.activity, page, viewerId) ? state.activity : initialActivity.activity;
  const merged = mergeActivity(held.items, items);
  const cached = new Set(merged.items.map((event) => event.id));
  const cursors = [held.oldestId, merged.oldestId, oldestWireId]
    .filter((id): id is number => id !== null);
  return {
    activity: {
      items: merged.items,
      oldestId: cursors.length === 0 ? null : Math.min(...cursors),
      complete: complete || (page.readThrough !== undefined && held.complete),
      read: state.activity.read,
      readThrough,
      // Local read/dismiss state only outlives rows still cached.
      readIds: state.activity.readIds.filter((id) => cached.has(id)),
      dismissedIds: state.activity.dismissedIds.filter((id) => cached.has(id)),
    },
  };
}

export function withEventMarked(
  state: ActivityState,
  list: "readIds" | "dismissedIds",
  eventId: number,
): Partial<ActivityState> {
  const marked = state.activity[list];
  if (marked.includes(eventId)) return {};
  return { activity: { ...state.activity, [list]: [...marked, eventId] } };
}
