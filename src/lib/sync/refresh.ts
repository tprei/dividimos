import {
  decodeHostedAssignmentRooms,
  decodeOpenAssignmentRooms,
} from "@/lib/ledger/decode-assignment-room";
import { decodeUserProfiles } from "@/lib/ledger/decode-expense";
import { decodeVendorChargesPage } from "@/lib/ledger/decode-vendor-charge";
import {
  CHARGES_READ_KEY,
  HOSTED_ASSIGNMENT_ROOMS_READ_KEY,
  MY_OPEN_ASSIGNMENT_ROOMS_READ_KEY,
  openAssignmentRoomsReadKey,
  useAppStore,
} from "@/stores/app-store";
import type { UserProfile } from "@/people/domain/person";
import type { PageCursor } from "@/shared/kernel/page";
import { getAuthGeneration, rpc } from "./client";
import { LedgerError } from "./errors";
import {
  beginRead,
  currentReadAttempt,
  invalidateReadAttempts,
  isCurrentRead,
  readAttemptsNow,
  trackedRead,
} from "./read-attempt";
import { openListedRooms, openListedSummaries } from "./read-publish";
import { refreshLedgerProjection } from "./encrypted-ledger-refresh";
import { loadReceivedTodayCents, openChargePage, vendorAccount } from "./vendor-charges";

export function readUserBlocks(): Promise<UserProfile[]> {
  return rpc("get_user_blocks", {}, decodeUserProfiles);
}

const inFlightOpenRooms = new Map<string, Promise<void>>();
let inFlightHostedRooms: Promise<void> | null = null;
let pendingHostedRooms: Promise<void> | null = null;
let inFlightMyOpenRooms: Promise<void> | null = null;
let pendingMyOpenRooms: Promise<void> | null = null;

export function invalidateSyncReads(): void {
  invalidateReadAttempts();
  inFlightOpenRooms.clear();
  inFlightHostedRooms = null;
  pendingHostedRooms = null;
  inFlightMyOpenRooms = null;
  pendingMyOpenRooms = null;
}

function startOpenAssignmentRoomsRead(groupId: string): Promise<void> | null {
  const state = useAppStore.getState();
  const cached = state.groups[groupId];
  const viewerId = state.me?.id ?? null;
  const readsRooms =
    cached === undefined ||
    cached.members.some(
      (member) => member.userId === viewerId && member.status === "accepted",
    );
  if (!readsRooms) return null;
  const roomsKey = openAssignmentRoomsReadKey(groupId);
  const roomsAttempt = beginRead(roomsKey);
  return trackedRead(
    roomsKey,
    roomsAttempt,
    () =>
      rpc(
        "list_open_assignment_rooms",
        { p_group_id: groupId },
        decodeOpenAssignmentRooms,
      ).then(openListedRooms),
    (rooms) => useAppStore.getState().applyOpenAssignmentRooms(groupId, rooms),
  ).then(
    (): undefined => undefined,
    (): undefined => undefined,
  );
}

export function refreshOpenAssignmentRooms(groupId: string): Promise<void> {
  const inFlight = inFlightOpenRooms.get(groupId);
  if (inFlight) return inFlight;

  const task = (startOpenAssignmentRoomsRead(groupId) ?? Promise.resolve()).finally(
    () => {
      if (inFlightOpenRooms.get(groupId) === task) inFlightOpenRooms.delete(groupId);
    },
  );
  inFlightOpenRooms.set(groupId, task);
  return task;
}

function runHostedRoomsRead(): Promise<void> {
  const attempt = beginRead(HOSTED_ASSIGNMENT_ROOMS_READ_KEY);
  const task: Promise<void> = trackedRead(
    HOSTED_ASSIGNMENT_ROOMS_READ_KEY,
    attempt,
    () => rpc("list_hosted_assignment_rooms", {}, decodeHostedAssignmentRooms).then(openListedSummaries),
    (rooms) => useAppStore.getState().applyHostedAssignmentRooms(rooms),
  )
    .then(
      (): undefined => undefined,
      (): undefined => undefined,
    )
    .finally(() => {
      if (inFlightHostedRooms === task) inFlightHostedRooms = null;
    });
  inFlightHostedRooms = task;
  return task;
}

export function refreshHostedAssignmentRooms(): Promise<void> {
  const current = inFlightHostedRooms;
  if (current === null) return runHostedRoomsRead();
  if (pendingHostedRooms !== null) return pendingHostedRooms;

  const authGeneration = getAuthGeneration();
  const followUp = current.then(() => {
    if (pendingHostedRooms === followUp) pendingHostedRooms = null;
    if (getAuthGeneration() !== authGeneration) return;
    return runHostedRoomsRead();
  });
  pendingHostedRooms = followUp;
  return followUp;
}

function runMyOpenRoomsRead(): Promise<void> {
  const attempt = beginRead(MY_OPEN_ASSIGNMENT_ROOMS_READ_KEY);
  // A per-group read that starts after the aggregate supersedes it for that
  // group: only groups whose per-group generation is untouched since this
  // read started may be patched by its response.
  const perGroupAtStart = readAttemptsNow();
  const appliesToGroup = (groupId: string): boolean =>
    currentReadAttempt(openAssignmentRoomsReadKey(groupId)) ===
    perGroupAtStart.get(openAssignmentRoomsReadKey(groupId));
  const task: Promise<void> = trackedRead(
    MY_OPEN_ASSIGNMENT_ROOMS_READ_KEY,
    attempt,
    () => rpc("list_my_open_assignment_rooms", {}, decodeOpenAssignmentRooms).then(openListedRooms),
    (rooms) =>
      useAppStore.getState().applyAllOpenAssignmentRooms(rooms, appliesToGroup),
  )
    .then(
      (): undefined => undefined,
      (): undefined => undefined,
    )
    .finally(() => {
      if (inFlightMyOpenRooms === task) inFlightMyOpenRooms = null;
    });
  inFlightMyOpenRooms = task;
  return task;
}

export function refreshMyOpenAssignmentRooms(): Promise<void> {
  const current = inFlightMyOpenRooms;
  if (current === null) return runMyOpenRoomsRead();
  if (pendingMyOpenRooms !== null) return pendingMyOpenRooms;

  const authGeneration = getAuthGeneration();
  const followUp = current.then(() => {
    if (pendingMyOpenRooms === followUp) pendingMyOpenRooms = null;
    if (getAuthGeneration() !== authGeneration) return;
    return runMyOpenRoomsRead();
  });
  pendingMyOpenRooms = followUp;
  return followUp;
}

export async function loadVendorCharges(cursor?: PageCursor): Promise<void> {
  const attempt = beginRead(CHARGES_READ_KEY);
  try {
    await trackedRead(
      CHARGES_READ_KEY,
      attempt,
      async () => {
        const account = await vendorAccount();
        const page = await rpc(
          "get_vendor_charges",
          {
            p_before_created_at: cursor?.createdAt ?? null,
            p_before_id: cursor?.id ?? null,
            p_limit: 50,
            p_wire_version: 1,
          },
          decodeVendorChargesPage,
        );
        const opened = await openChargePage(account, page);
        const total = cursor === undefined ? await loadReceivedTodayCents(account) : undefined;
        return { opened, total };
      },
      ({ opened, total }) => {
        useAppStore.getState().applyChargePage(opened, cursor === undefined);
        if (total !== undefined) useAppStore.getState().setReceivedTodayCents(total);
      },
    );
  } catch (error) {
    if (
      isCurrentRead(CHARGES_READ_KEY, attempt) &&
      !(error instanceof LedgerError && error.code === "network")
    ) {
      useAppStore.getState().clearVendorHistory();
    }
    throw error;
  }
}

export function refreshGroup(groupId: string): Promise<void> {
  void refreshOpenAssignmentRooms(groupId);
  return refreshLedgerProjection(groupId);
}

export {
  refreshLedgerExpense as refreshExpense,
  loadMoreLedgerExpenses as loadMoreExpenses,
  loadMyLedgerExpenses as loadMyExpenses,
} from "./ledger-expense-read";
export { refreshLedgerSettlement as refreshSettlement } from "./ledger-settlement-read";
export { refreshLedgerSharedSpending as refreshSharedSpending } from "./ledger-shared-spending";
export { loadLedgerActivity as loadActivity } from "./ledger-events";
export { loadLedgerConversation as loadConversation } from "./ledger-conversation-read";
