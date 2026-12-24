import { importAeadKey } from "@/keys/infrastructure/encryption";
import type { SealedRoomSummary } from "@/rooms/infrastructure/sealed-room-wire";
import type { AssignmentRoomSummary, LockedAssignmentRoomSummary } from "@/rooms/domain/room";
import { LedgerError } from "@/shared/kernel/request-error";
import { sessionUserId } from "@/keys/application/unlock-account";
import { readRoomKey } from "./room-expense-version";
import { openSealedRoomSummary } from "@/rooms/infrastructure/open-room-view";

const LOCKED_KEY_CODES: readonly string[] = [
  "account_locked",
  "group_locked",
  "not_a_member",
  "room_cancelled",
  "room_closed",
];

export function lockedRoomSummary(wire: SealedRoomSummary): LockedAssignmentRoomSummary {
  return {
    locked: true,
    id: wire.id,
    groupId: wire.groupId,
    status: wire.status,
    revision: wire.revision,
    host: wire.host,
    createdAt: wire.createdAt,
    itemCount: wire.itemCount,
    ownedItemCount: wire.ownedItemCount,
    expenseId: wire.expenseId,
  };
}

export async function openListedRoomSummary(wire: SealedRoomSummary): Promise<AssignmentRoomSummary> {
  const role = wire.host.id === (await sessionUserId()) ? "host" : "participant";
  let roomKey: Uint8Array;
  try {
    roomKey = await readRoomKey(wire.id, role);
  } catch (error) {
    // The key is withheld from this viewer or this device; the row keeps its header and stays sealed.
    if (error instanceof LedgerError && LOCKED_KEY_CODES.includes(error.code)) {
      return lockedRoomSummary(wire);
    }
    throw error;
  }
  return openSealedRoomSummary(wire, await importAeadKey(roomKey));
}

