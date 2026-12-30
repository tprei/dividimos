import { inInviteTurn } from "@/rooms/application/invite-turn";
import { getRoomJoinToken } from "@/rooms/application/room-invite";
import { useRoomStore } from "@/rooms/application/room-store";
import { drawRoomNumber, type RoomBillName } from "@/rooms/domain/room-number";
import { readCredentials, writeCredentials } from "@/rooms/infrastructure/room-credentials";
import { deriveRoomNumberKey, openRoomInvite, sealRoomInvite } from "@/rooms/infrastructure/room-number-capsule";
import { decodeRoomNumberFound, decodeRoomNumberSet } from "@/rooms/infrastructure/room-number-wire";
import { rpc } from "@/shared/backend/rpc";
import { currentSession } from "@/shared/backend/session";
import { toPgBytea } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";

const MAX_DRAWS = 5;

export interface RoomNumber {
  digits: string;
  /** By this device's clock, in milliseconds. */
  expiresAt: number;
}

function randomIndex(count: number): number {
  const [value = 0] = globalThis.crypto.getRandomValues(new Uint32Array(1));
  return Math.floor((value / 2 ** 32) * count);
}

function keptNumber(roomId: string): RoomNumber | null {
  const { joinToken, number } = readCredentials(roomId);
  if (number === undefined || number.joinToken !== joinToken || number.expiresAt <= Date.now()) return null;
  return { digits: number.digits, expiresAt: number.expiresAt };
}

function billNameFor(roomId: string): RoomBillName {
  const room = useRoomStore.getState().rooms[roomId]?.view?.room;
  const host = room?.participants.find(({ id }) => id === room.selfParticipantId);
  return { title: room?.title ?? "", host: host?.displayName ?? "" };
}

async function numberRoom(roomId: string): Promise<RoomNumber> {
  const session = currentSession();
  const fragment = getRoomJoinToken(roomId);
  const { joinToken } = readCredentials(roomId);
  if (fragment === null || joinToken === undefined) throw new RequestError("invalid_token");
  for (let draw = 1; ; draw += 1) {
    const digits = drawRoomNumber(randomIndex);
    const key = await deriveRoomNumberKey(digits);
    const inviteCt = await sealRoomInvite(key, { roomId, fragment, ...billNameFor(roomId) });
    session.assertCurrent();
    try {
      const { lifetimeSeconds } = await rpc(
        "set_assignment_room_number",
        { p_room_id: roomId, p_lookup: toPgBytea(key.lookup), p_invite_ct: toPgBytea(inviteCt) },
        decodeRoomNumberSet,
      );
      session.assertCurrent();
      const expiresAt = Date.now() + lifetimeSeconds * 1000;
      writeCredentials(roomId, { ...readCredentials(roomId), number: { digits, joinToken, expiresAt } });
      return { digits, expiresAt };
    } catch (error) {
      const taken = error instanceof RequestError && error.code === "room_number_taken";
      if (!taken || draw === MAX_DRAWS) throw error;
    }
  }
}

/** The number that opens this room now: the one already given out while it lasts, or a new one. */
export function roomNumber(roomId: string): Promise<RoomNumber> {
  return inInviteTurn(roomId, async () => keptNumber(roomId) ?? numberRoom(roomId));
}

const foundBills = new Map<string, RoomBillName>();

/** Where the invite behind a number leads. */
export async function findRoomByNumber(digits: string): Promise<string> {
  const key = await deriveRoomNumberKey(digits);
  const { inviteCt } = await rpc(
    "find_assignment_room_number",
    { p_lookup: toPgBytea(key.lookup) },
    decodeRoomNumberFound,
  );
  if (inviteCt === null) throw new RequestError("room_number_not_found");
  const { roomId, url, title, host } = await openRoomInvite(key, inviteCt);
  foundBills.set(roomId, { title, host });
  return url;
}

/** The bill a typed number led to, to check before joining. An invite link does not say. */
export function foundBill(roomId: string): RoomBillName | null {
  const bill = foundBills.get(roomId);
  return bill?.title && bill.host ? bill : null;
}
