import { importAeadKey } from "@/lib/e2ee/aead";
import type { SealedRoomSummary } from "@/lib/ledger/decode-sealed-room";
import type { LockedAssignmentRoomSummary, OpenedAssignmentRoomSummary } from "@/types/assignment-room";
import { LedgerError } from "./errors";
import { sessionUserId } from "./keys";
import { readRoomKey } from "./room-ledger-version";
import { openSealedRoomSummary } from "./sealed-room-view";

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

export async function openListedRoomSummary(wire: SealedRoomSummary): Promise<OpenedAssignmentRoomSummary | LockedAssignmentRoomSummary> {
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
