import type { GroupEvent } from "@/conversations/domain/message";
import type { GroupSnapshot } from "@/groups/domain/group";

/**
 * Newest activity timestamp across the authoritative group snapshots. Group
 * snapshots already carry `lastActivityAt`, so the badge reads the same data
 * the rest of the app trusts instead of keeping its own copy.
 */
export function newestActivityAt(
  groups: Record<string, GroupSnapshot>,
  hiddenGroupIds: ReadonlySet<string>,
): string | null {
  let newest: string | null = null;
  for (const snapshot of Object.values(groups)) {
    if (hiddenGroupIds.has(snapshot.group.id)) continue;
    if (snapshot.lastActivityAt !== null && (newest === null || snapshot.lastActivityAt > newest)) {
      newest = snapshot.lastActivityAt;
    }
  }
  return newest;
}

/** The id of the newest event the group snapshots know about, or 0 without any. */
export function newestEventId(groups: Record<string, GroupSnapshot>): number {
  return Object.values(groups).reduce((newest, { lastEventId }) => Math.max(newest, lastEventId), 0);
}

/**
 * Whether this account has activity newer than what it last saw. An account
 * with no recorded view has seen nothing, so any activity is unread.
 */
export function hasUnreadActivity(
  newestAt: string | null,
  viewedAt: string | undefined,
): boolean {
  if (newestAt === null) return false;
  if (viewedAt === undefined) return true;
  return newestAt > viewedAt;
}

/**
 * Whether a single activity row is still unread for this account: an explicit
 * read always wins, and without one the row is unread when it was published
 * after the account last viewed the activity page.
 */
export function isEventUnread(
  event: Pick<GroupEvent, "id" | "createdAt">,
  readIds: readonly number[],
  viewedAt: string | undefined,
): boolean {
  if (readIds.includes(event.id)) return false;
  if (viewedAt === undefined) return true;
  return event.createdAt > viewedAt;
}
