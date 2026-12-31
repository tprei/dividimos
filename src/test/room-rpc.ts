import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { randomBytes } from "@/keys/infrastructure/hash";
import { sealRoomPerson } from "@/rooms/infrastructure/room-draft-format";
import { decodeSealedRoomView, type SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import type { Database } from "@/shared/backend/database";
import { toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { actorRpcValue } from "./e2ee-actor-rpc";

type Client = SupabaseClient<Database>;
type RpcAnswer = Parameters<typeof actorRpcValue>[0];
type ItemAtRevision = { id: string; revision: number };
export type CreateRoomArgs = Database["public"]["Functions"]["create_assignment_room"]["Args"];

/** A join token a case can recognise: the same letter all the way. */
export function joinToken(letter: string): string {
  return `armj1_${letter.repeat(43)}`;
}

/** A member token a case can recognise: the same letter all the way. */
export function memberToken(letter: string): string {
  return `armm1_${letter.repeat(43)}`;
}

export function randomJoinToken(): string {
  return `armj1_${toBase64Url(randomBytes(32))}`;
}

export function randomMemberToken(): string {
  return `armm1_${toBase64Url(randomBytes(32))}`;
}

/** The decoded room of a call that has to succeed. The calls below stay raw, so a refusal reads their error. */
export async function sealedRoomView(call: PromiseLike<RpcAnswer>): Promise<SealedRoomView> {
  return actorRpcValue(await call, decodeSealedRoomView);
}

/** A new participant and their name sealed for the room. */
export async function roomPersonArgs(roomId: string, roomKey: Uint8Array, displayName: string) {
  const participantId = crypto.randomUUID();
  const person = await sealRoomPerson({
    roomId,
    slotId: participantId,
    key: await importAeadKey(roomKey),
    person: { v: 1, displayName, avatarUrl: null },
  });
  return { p_participant_id: participantId, p_person_ct: toPgBytea(person) };
}

export async function joinRoomCall(
  client: Client,
  room: { roomId: string; joinToken: string; roomKey: Uint8Array },
  person: { memberToken: string; displayName: string },
) {
  return client.rpc("join_assignment_room", {
    p_room_id: room.roomId,
    p_join_token: room.joinToken,
    p_member_token: person.memberToken,
    ...(await roomPersonArgs(room.roomId, room.roomKey, person.displayName)),
  });
}

/** Joins as someone new and returns the id their phone picked, which the room has to keep. */
export async function joinWithOwnSlot(
  client: Client,
  room: { roomId: string; joinToken: string; roomKey: Uint8Array },
  displayName: string,
): Promise<string> {
  const person = await roomPersonArgs(room.roomId, room.roomKey, displayName);
  const wire = await sealedRoomView(
    client.rpc("join_assignment_room", {
      p_room_id: room.roomId,
      p_join_token: room.joinToken,
      p_member_token: randomMemberToken(),
      ...person,
    }),
  );
  await openSealedRoomView(wire, await importAeadKey(room.roomKey));
  return person.p_participant_id;
}

export async function enterRoomCall(
  client: Client,
  room: { roomId: string; roomKey: Uint8Array },
  person: { memberToken: string; displayName: string },
) {
  return client.rpc("enter_group_assignment_room", {
    p_room_id: room.roomId,
    p_member_token: person.memberToken,
    ...(await roomPersonArgs(room.roomId, room.roomKey, person.displayName)),
  });
}

/** `memberToken` is null when the caller is signed in as the host. */
export function readRoomCall(client: Client, roomId: string, memberToken: string | null) {
  return client.rpc("get_assignment_room", { p_room_id: roomId, p_member_token: memberToken as string });
}

/** `memberToken` is null when the caller is signed in as the host. */
export function claimCall(
  client: Client,
  roomId: string,
  claim: { memberToken: string | null; item: ItemAtRevision; participantId: string; ticks: number },
) {
  return client.rpc("set_assignment_room_claim", {
    p_room_id: roomId,
    p_member_token: claim.memberToken as string,
    p_item_id: claim.item.id,
    p_participant_id: claim.participantId,
    p_expected_item_revision: claim.item.revision,
    p_ticks: claim.ticks,
  });
}

export function itemClaimsCall(
  client: Client,
  roomId: string,
  item: ItemAtRevision,
  claims: ReadonlyArray<{ participantId: string; ticks: number }>,
) {
  return client.rpc("set_assignment_room_item_claims", {
    p_room_id: roomId,
    p_item_id: item.id,
    p_expected_item_revision: item.revision,
    p_claims: claims.map(({ participantId, ticks }) => ({ participantId, ticks })),
  });
}

/** `joinToken` is the token the room takes once the participant is out. */
export function removeParticipantCall(
  client: Client,
  roomId: string,
  removal: { participantId: string; revision: number; joinToken: string },
) {
  return client.rpc("remove_assignment_room_participant", {
    p_room_id: roomId,
    p_participant_id: removal.participantId,
    p_expected_revision: removal.revision,
    p_join_token: removal.joinToken,
  });
}

export function closeRoomCall(client: Client, roomId: string, revision: number) {
  return client.rpc("close_assignment_room", { p_room_id: roomId, p_expected_revision: revision });
}

export function cancelRoomCall(client: Client, roomId: string, revision: number) {
  return client.rpc("cancel_assignment_room", { p_room_id: roomId, p_expected_revision: revision });
}

const ItemPayload = z.object({
  id: z.string(),
  ordinal: z.number(),
  quantityMilliunits: z.number(),
  ct: z.string(),
});

/** The same room with one item created in `splitMode`, which the sealed draft leaves out. */
export function withItemSplitMode(args: CreateRoomArgs, ordinal: number, splitMode: string): CreateRoomArgs {
  const items = z.array(ItemPayload).parse(args.p_items);
  return {
    ...args,
    p_items: items.map((item) => (item.ordinal === ordinal ? { ...item, splitMode } : item)),
  };
}
