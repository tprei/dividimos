import { inInviteTurn } from "@/rooms/application/invite-turn";
import { getRoomJoinToken } from "@/rooms/application/room-invite";
import { drawRoomWords, parseRoomWords, type RoomWords, roomWordsText } from "@/rooms/domain/room-words";
import { readCredentials, writeCredentials } from "@/rooms/infrastructure/room-credentials";
import { deriveRoomWordsKey, openRoomInvite, sealRoomInvite } from "@/rooms/infrastructure/room-words-capsule";
import { decodeRoomWordsFound, decodeRoomWordsSet } from "@/rooms/infrastructure/room-words-wire";
import { rpc } from "@/shared/backend/rpc";
import { currentSession } from "@/shared/backend/session";
import { toPgBytea } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";

const MAX_DRAWS = 5;
/** Words about to expire are replaced before the host says them out loud. */
const FRESH_FOR_MS = 60 * 60 * 1000;

function randomIndex(count: number): number {
  const [value = 0] = globalThis.crypto.getRandomValues(new Uint32Array(1));
  return Math.floor((value / 2 ** 32) * count);
}

function keptWords(roomId: string): RoomWords | null {
  const { joinToken, words } = readCredentials(roomId);
  if (words === undefined || words.joinToken !== joinToken) return null;
  if (Date.parse(words.expiresAt) - Date.now() < FRESH_FOR_MS) return null;
  return parseRoomWords(words.text);
}

async function nameRoom(roomId: string): Promise<RoomWords> {
  const session = currentSession();
  const fragment = getRoomJoinToken(roomId);
  const { joinToken } = readCredentials(roomId);
  if (fragment === null || joinToken === undefined) throw new RequestError("invalid_token");
  for (let draw = 1; ; draw += 1) {
    const words = drawRoomWords(randomIndex);
    const { lookup, inviteCt } = await sealRoomInvite(words, roomId, fragment);
    session.assertCurrent();
    try {
      const { expiresAt } = await rpc(
        "set_assignment_room_words",
        { p_room_id: roomId, p_lookup: toPgBytea(lookup), p_invite_ct: toPgBytea(inviteCt) },
        decodeRoomWordsSet,
      );
      session.assertCurrent();
      writeCredentials(roomId, {
        ...readCredentials(roomId),
        words: { text: roomWordsText(words), joinToken, expiresAt },
      });
      return words;
    } catch (error) {
      const taken = error instanceof RequestError && error.code === "room_words_taken";
      if (!taken || draw === MAX_DRAWS) throw error;
    }
  }
}

/** The words that open this room now, choosing them when there are none for its current invite. */
export function roomWords(roomId: string): Promise<RoomWords> {
  return inInviteTurn(roomId, async () => keptWords(roomId) ?? nameRoom(roomId));
}

/** Other words for the same room. The ones before them stop working; the link and the QR code do not. */
export function replaceRoomWords(roomId: string): Promise<RoomWords> {
  return inInviteTurn(roomId, () => nameRoom(roomId));
}

/** Where the invite behind two words leads. */
export async function findRoomByWords(words: RoomWords): Promise<string> {
  const key = await deriveRoomWordsKey(words);
  const { inviteCt } = await rpc(
    "find_assignment_room_words",
    { p_lookup: toPgBytea(key.lookup) },
    decodeRoomWordsFound,
  );
  if (inviteCt === null) throw new RequestError("room_words_not_found");
  return (await openRoomInvite(key, inviteCt)).url;
}
