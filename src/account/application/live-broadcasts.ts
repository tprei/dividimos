import * as z from "zod/mini";
import { loadLockedGroups } from "@/conversations/application/load-locked-groups";
import { loadGroup } from "@/groups/application/load-group";
import { selectLedgerRead } from "@/groups/application/money-read";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import { openListedRoomSummary } from "@/rooms/application/open-room-summary";
import type { RoomSummary } from "@/rooms/domain/room";
import { SealedRoomSummarySchema } from "@/rooms/infrastructure/sealed-room-wire";
import type { Session } from "@/shared/backend/session";
import { logSyncFailure } from "@/shared/kernel/request-error";
import { WireString } from "@/shared/kernel/wire";
import { useAppStore } from "@/store/app-store";
import { catchUpStartUp } from "./start-up";

const LedgerBroadcastSchema = z.object({
  group_id: WireString,
  ledger_version: z.number(),
  event_id: z.nullable(z.number()),
});

const MembershipBroadcastSchema = z.object({ group_id: WireString });

export function parseMembershipPayload(
  raw: unknown,
): z.output<typeof MembershipBroadcastSchema> | null {
  const parsed = MembershipBroadcastSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function shouldRefreshGroup(
  snapshot: GroupSnapshot | undefined,
  read: LedgerReadStatus,
  payload: unknown,
): boolean {
  const parsed = LedgerBroadcastSchema.safeParse(payload);
  if (!parsed.success) return false;
  if (!snapshot) return true;
  const { ledger_version: ledgerVersion, event_id: eventId } = parsed.data;
  const foldedSeq = read.kind === "ready" || read.kind === "stale" ? read.lastSeq : 0;
  const shownVersion = Math.min(foldedSeq, snapshot.group.ledgerVersion);
  return ledgerVersion > shownVersion || (eventId !== null && eventId > snapshot.lastEventId);
}

export function handleLedgerBroadcast(groupId: string, payload: unknown): void {
  const state = useAppStore.getState();
  if (shouldRefreshGroup(state.groups[groupId], selectLedgerRead(state, groupId), payload)) {
    void loadGroup(groupId).catch(() => {});
  }
}

const RoomBroadcastSchema = z.strictObject({
  room: SealedRoomSummarySchema,
  id: z.optional(z.unknown()),
});

export async function parseRoomBroadcast(raw: unknown): Promise<RoomSummary | null> {
  const parsed = RoomBroadcastSchema.safeParse(raw);
  return parsed.success ? openListedRoomSummary(parsed.data.room) : null;
}

export async function handleRoomBroadcast(payload: unknown, session: Session): Promise<void> {
  if (!session.isCurrent()) return;
  const room = await parseRoomBroadcast(payload);
  if (room === null || !session.isCurrent()) return;
  // New-target rooms carry no group id, so there is no group to check.
  if (room.groupId !== null && !useAppStore.getState().groups[room.groupId]) return;
  useAppStore.getState().applyAssignmentRoomSummaries([room]);
}

export function catchUpMemberships(): void {
  void catchUpStartUp().catch(() => {});
}

export function handleMembershipBroadcast(payload: unknown): void {
  if (parseMembershipPayload(payload)) catchUpMemberships();
}

export function refreshLockedInBackground(origin: string): void {
  void loadLockedGroups().catch((error: unknown) =>
    logSyncFailure(`[${origin}] a locked ledger refresh failed:`, error),
  );
}
