import { importAeadKey } from "@/keys/infrastructure/encryption";
import { codePoints, MAX_GUEST_DISPLAY_NAME_CODE_POINTS } from "@/ledger/domain/fact-codec";
import { useRoomStore } from "@/rooms/application/room-store";
import {
  loadRoom,
  loadRoomAsMember,
  openRoomView,
  publishRoom,
  mayBeLostResponse,
  clearRoomAccess,
} from "@/rooms/application/load-room";
import { loadSignedInAccount } from "@/rooms/application/start-up-connection";
import {
  JOIN_TOKEN,
  readCredentials,
  randomUuid,
  randomToken,
  writeCredentials,
} from "@/rooms/infrastructure/room-credentials";
import type { RoomView } from "@/rooms/domain/room";
import { type RoomPersonV1, sealRoomPerson } from "@/rooms/infrastructure/room-draft-format";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { getSupabase, rpc } from "@/shared/backend/rpc";
import { currentSession } from "@/shared/backend/session";
import { fromBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

export interface JoinRoomInput {
  roomId: string;
  joinToken: string;
  displayName: string;
}

function personDisplayName(raw: string): string {
  const name = raw.trim();
  if (name.length === 0 || codePoints(name) > MAX_GUEST_DISPLAY_NAME_CODE_POINTS) {
    throw new RequestError("invalid_argument");
  }
  return name;
}

export async function accountPerson(): Promise<RoomPersonV1> {
  const session = currentSession();
  if (useAppStore.getState().me === null) {
    await loadSignedInAccount.call();
    session.assertCurrent();
  }
  const me = useAppStore.getState().me;
  if (me === null) throw new RequestError("unknown");
  return { v: 1, displayName: personDisplayName(me.name), avatarUrl: me.avatarUrl };
}

export async function sealPerson(
  roomId: string,
  participantId: string,
  roomKey: Uint8Array,
  person: RoomPersonV1,
): Promise<Uint8Array> {
  const key = await importAeadKey(roomKey);
  return sealRoomPerson({ roomId, slotId: participantId, key, person });
}

/**
 * Presentation-only identity for the public join form: the room screen needs
 * to know whether the visitor already has a Dividimos account so it can hide
 * the guest-name field. The join RPC itself still identifies the actor through
 * `auth.uid()`; this never authorizes anything.
 */
export async function getRoomJoinAccount(): Promise<{ id: string } | null> {
  const { data, error } = await getSupabase().auth.getSession();
  if (error) throw error;
  const user = data.session?.user ?? null;
  return user ? { id: user.id } : null;
}

export async function joinRoom(input: JoinRoomInput): Promise<RoomView> {
  if (!JOIN_TOKEN.test(input.joinToken)) throw new RequestError("invalid_token");
  const prior = readCredentials(input.roomId);
  const otherInvite = prior.inviteToken !== input.joinToken;
  if (prior.memberToken && (otherInvite || prior.inviteKey)) return loadRoomAsMember(input.roomId);
  const storedKey = prior.inviteKey ?? prior.roomKey;
  if (storedKey === undefined || otherInvite) {
    throw new RequestError("invalid_token");
  }
  const roomKey = fromBase64Url(storedKey);
  const account = await getRoomJoinAccount();
  const person: RoomPersonV1 =
    account === null
      ? { v: 1, displayName: personDisplayName(input.displayName), avatarUrl: null }
      : await accountPerson();
  const participantId = randomUuid();
  const memberToken = prior.memberToken ?? randomToken("armm1");
  const personCt = await sealPerson(input.roomId, participantId, roomKey, person);
  writeCredentials(input.roomId, { inviteToken: input.joinToken, memberToken, roomKey: storedKey });
  const attempt = useRoomStore.getState().beginRead(input.roomId);
  const session = currentSession();
  try {
    const wire = await rpc(
      "join_assignment_room",
      {
        p_room_id: input.roomId,
        p_join_token: input.joinToken,
        p_member_token: memberToken,
        p_participant_id: participantId,
        p_person_ct: toPgBytea(personCt),
      },
      decodeSealedRoomView,
    );
    session.assertCurrent();
    const view = await openRoomView(input.roomId, wire, roomKey);
    writeCredentials(input.roomId, {
      memberToken: view.role === "host" ? undefined : memberToken,
      roomKey: storedKey,
    });
    publishRoom(view, attempt, session);
    return view;
  } catch (error) {
    session.assertCurrent();
    if (mayBeLostResponse(error)) {
      const recovered = await loadRoomAsMember(input.roomId).catch(() => null);
      session.assertCurrent();
      if (recovered) return recovered;
      writeCredentials(input.roomId, { ...readCredentials(input.roomId), memberToken });
      throw error;
    }
    if (error instanceof RequestError && error.code === "invalid_token") {
      clearRoomAccess(input.roomId);
      const hosted =
        account &&
        (await loadRoom(input.roomId).catch((failure: unknown) => {
          if (mayBeLostResponse(failure)) throw failure;
          return null;
        }));
      session.assertCurrent();
      if (hosted?.role === "host") {
        writeCredentials(input.roomId, { roomKey: storedKey });
        return hosted;
      }
    }
    useRoomStore.getState().remove(input.roomId);
    throw error;
  }
}
