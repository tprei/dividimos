import { importAeadKey } from "@/keys/infrastructure/encryption";
import { fromBase64Url, toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { sealRoomPerson, type RoomPersonV1 } from "@/rooms/infrastructure/room-draft-format";
import type {
  AssignmentGroupTarget,
  RoomView,
  SetAssignmentClaimInput,
  SetAssignmentItemClaimsInput,
  SetAssignmentItemSplitModeInput,
  SetAssignmentShareMemberInput,
  SplitAssignmentLeftoversInput,
} from "@/rooms/domain/room";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
import type { MutationAck } from "@/ledger/domain/mutation-ack";
import type { ExpenseItemPayload, ExpensePayload } from "@/ledger/domain/expense-record";
import { decodeAnnounceRoomResult } from "@/rooms/infrastructure/room-wire";
import { decodeSealedRoomView, type SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { codePoints, MAX_GUEST_DISPLAY_NAME_CODE_POINTS } from "@/ledger/infrastructure/fact-codec";
import { JsonObject } from "@/shared/kernel/wire";
import { useRoomStore, type RoomAttempt } from "@/rooms/application/room-store";
import { useAppStore } from "@/store/app-store";
import { getSupabase, rpc } from "@/shared/backend/rpc";
import { getAuthGeneration } from "@/shared/backend/session";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { notify } from "@/notifications/application/announce-event";
import { loadGroup } from "@/groups/application/load-group";
import { loadSignedInAccount } from "@/rooms/application/start-up-connection";
import { readRoomKey } from "./room-expense-version";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";

interface StoredRoomCredentials {
  joinToken?: string;
  memberToken?: string;
  roomKey?: string;
  inviteToken?: string;
}

export interface CreateRoomInput {
  groupTarget: AssignmentGroupTarget;
  header: {
    title: string;
    occurredOn: string;
    serviceFeeBasisPoints: number;
    fixedFeeCents: number;
  };
  items: Array<ExpenseItemPayload & { splitMode: ClaimMode }>;
  participants: Array<{
    id: string;
    displayName: string;
    userId: string | null;
  }>;
}

export interface JoinRoomInput {
  roomId: string;
  joinToken: string;
  displayName: string;
}

export interface EnterGroupRoomInput {
  groupId: string;
  roomId: string;
}

export interface RemoveRoomParticipantInput {
  roomId: string;
  participantId: string;
  expectedRevision: number;
}

export interface RoomRevisionInput {
  roomId: string;
  expectedRevision: number;
}

export interface FinalizeRoomInput extends RoomRevisionInput {
  payload: ExpensePayload;
}

export interface FinalizeRoomOutput {
  room: RoomView;
  ack: MutationAck;
}

const CREDENTIAL_PREFIX = "dividimos.assignment-room.";
const JOIN_TOKEN = /^armj1_[A-Za-z0-9_-]{43}$/;
const MEMBER_TOKEN = /^armm1_[A-Za-z0-9_-]{43}$/;
const topics = new Map<string, string>();

const ENTER_REFRESH_GROUP_CODES: Partial<Record<RequestErrorCode, true>> = {
  invalid_token: true,
  not_a_member: true,
  room_closed: true,
  room_cancelled: true,
  room_not_found: true,
};

function storage(): Storage {
  if (typeof window === "undefined" || !window.localStorage) {
    throw new RequestError("invalid_token");
  }
  return window.localStorage;
}

function credentialKey(roomId: string): string {
  return `${CREDENTIAL_PREFIX}${roomId}`;
}

function readCredentials(roomId: string): StoredRoomCredentials {
  let raw: string | null;
  try {
    raw = storage().getItem(credentialKey(roomId));
  } catch (cause) {
    throw new RequestError("invalid_token", { cause });
  }
  if (raw === null) return {};
  try {
    const value: unknown = JSON.parse(raw);
    const parsed = JsonObject.safeParse(value);
    if (!parsed.success) return {};
    const record = parsed.data;
    return {
      joinToken:
        typeof record.joinToken === "string" && JOIN_TOKEN.test(record.joinToken)
          ? record.joinToken
          : undefined,
      memberToken:
        typeof record.memberToken === "string" && MEMBER_TOKEN.test(record.memberToken)
          ? record.memberToken
          : undefined,
      roomKey: typeof record.roomKey === "string" && /^[A-Za-z0-9_-]{43}$/.test(record.roomKey)
        ? record.roomKey : undefined,
      inviteToken: typeof record.inviteToken === "string" && JOIN_TOKEN.test(record.inviteToken)
        ? record.inviteToken : undefined,
    };
  } catch {
    return {};
  }
}

function writeCredentials(roomId: string, value: StoredRoomCredentials): void {
  try {
    if (!value.joinToken && !value.memberToken && !value.inviteToken && !value.roomKey) {
      storage().removeItem(credentialKey(roomId));
      return;
    }
    storage().setItem(credentialKey(roomId), JSON.stringify(value));
  } catch (cause) {
    throw new RequestError("invalid_token", { cause });
  }
}

export function getRoomKeyBytes(roomId: string): Uint8Array | null {
  const { roomKey } = readCredentials(roomId);
  return roomKey === undefined ? null : fromBase64Url(roomKey);
}

export function rememberRoomKey(roomId: string, roomKey: Uint8Array): void {
  writeCredentials(roomId, { ...readCredentials(roomId), roomKey: toBase64Url(roomKey) });
}

export function roomInviteToken(
  roomId: string, invite?: { joinToken: string; roomKey: Uint8Array },
): string | null {
  const credentials = readCredentials(roomId);
  if (invite && !credentials.memberToken && !credentials.joinToken) {
    writeCredentials(roomId, { inviteToken: invite.joinToken, roomKey: toBase64Url(invite.roomKey) });
    return invite.joinToken;
  }
  return credentials.inviteToken ?? null;
}

export function clearAllRoomCredentials(): void {
  try {
    const roomStorage = storage();
    const keys: string[] = [];
    for (let index = 0; index < roomStorage.length; index += 1) {
      const key = roomStorage.key(index);
      if (key?.startsWith(CREDENTIAL_PREFIX)) keys.push(key);
    }
    for (const key of keys) roomStorage.removeItem(key);
  } catch {
    // Credential cleanup is best effort when browser storage is unavailable.
  }
}

function randomToken(prefix: "armj1" | "armm1"): string {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.getRandomValues) throw new RequestError("invalid_token");
  try {
    const bytes = new Uint8Array(32);
    cryptoApi.getRandomValues(bytes);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    const encoded = btoa(binary)
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
    if (encoded.length !== 43) throw new Error("invalid credential length");
    return `${prefix}_${encoded}`;
  } catch (cause) {
    throw new RequestError("invalid_token", { cause });
  }
}

function randomUuid(): string {
  if (!globalThis.crypto?.randomUUID) throw new RequestError("invalid_token");
  return globalThis.crypto.randomUUID();
}

function rememberTransport(view: RoomView): void {
  const topic = view.room.topic;
  if (topic) topics.set(view.room.id, topic);
}

function publish(
  view: RoomView,
  attempt: RoomAttempt,
  authGeneration: number
): boolean {
  const store = useRoomStore.getState();
  if (getAuthGeneration() !== authGeneration || !store.isCurrent(view.room.id, attempt)) {
    return false;
  }
  rememberTransport(view);
  return store.install(view, attempt);
}

export { publish as publishAssignmentRoom };

export async function openRoomView(
  roomId: string,
  wire: SealedRoomView,
  roomKey: Uint8Array,
): Promise<RoomView> {
  if (wire.room.id !== roomId) throw new RequestError("invalid_wire");
  return openSealedRoomView(wire, await importAeadKey(roomKey));
}

async function openRoomWire(
  roomId: string,
  wire: SealedRoomView,
): Promise<RoomView> {
  const roomKey = getRoomKeyBytes(roomId) ?? (await readRoomKey(roomId, wire.role));
  return openRoomView(roomId, wire, roomKey);
}

function personDisplayName(raw: string): string {
  const name = raw.trim();
  if (name.length === 0 || codePoints(name) > MAX_GUEST_DISPLAY_NAME_CODE_POINTS) {
    throw new RequestError("invalid_argument");
  }
  return name;
}

async function accountPerson(): Promise<RoomPersonV1> {
  const generation = getAuthGeneration();
  if (useAppStore.getState().me === null) {
    await loadSignedInAccount.call();
    if (getAuthGeneration() !== generation) throw new RequestError("unauthenticated");
  }
  const me = useAppStore.getState().me;
  if (me === null) throw new RequestError("unknown");
  return { v: 1, displayName: personDisplayName(me.name), avatarUrl: me.avatarUrl };
}

async function sealPerson(
  roomId: string,
  participantId: string,
  roomKey: Uint8Array,
  person: RoomPersonV1,
): Promise<Uint8Array> {
  const key = await importAeadKey(roomKey);
  return sealRoomPerson({ roomId, slotId: participantId, key, person });
}

function errorCode(error: unknown) {
  return error instanceof RequestError ? error.code : "unknown";
}

async function mutateRoom(
  roomId: string,
  request: () => Promise<SealedRoomView>
): Promise<RoomView> {
  const store = useRoomStore.getState();
  const attempt = store.capture(roomId);
  const authGeneration = getAuthGeneration();
  try {
    const view = await openRoomWire(roomId, await request());
    publish(view, attempt, authGeneration);
    return view;
  } catch (error) {
    if (
      error instanceof RequestError &&
      (error.code === "stale_version" || error.code === "item_unavailable")
    ) {
      await loadRoom(roomId).catch(() => undefined);
    }
    throw error;
  }
}

export function getRoomTopic(roomId: string): string | null {
  return topics.get(roomId) ?? null;
}


export function localJoinToken(roomId: string): string | null {
  return readCredentials(roomId).joinToken ?? null;
}
export function getRoomMemberToken(roomId: string): string | null {
  return readCredentials(roomId).memberToken ?? null;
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

function forgetRoomCredentials(roomId: string): void {
  topics.delete(roomId);
  writeCredentials(roomId, {});
}

export function forgetRoomJoinToken(roomId: string): void {
  try {
    const { memberToken, roomKey } = readCredentials(roomId);
    writeCredentials(roomId, { memberToken, roomKey: memberToken ? roomKey : undefined });
  } catch {
    // The recorded room remains valid when browser storage is unavailable.
  }
}

function forgetRoomMemberToken(roomId: string): void {
  writeCredentials(roomId, { ...readCredentials(roomId), memberToken: undefined });
}

export function clearRoomAccess(roomId: string): void {
  try {
    forgetRoomCredentials(roomId);
  } finally {
    useRoomStore.getState().remove(roomId);
  }
}

export function resetRoomRuntime(): void {
  topics.clear();
  useRoomStore.getState().reset();
}

export function mayBeLostResponse(error: unknown): boolean {
  return (
    error instanceof RequestError &&
    (error.code === "network" || error.code === "unknown")
  );
}

export async function announceRoom(roomId: string, groupId: string): Promise<void> {
  const result = await rpc(
    "announce_assignment_room",
    { p_room_id: roomId },
    decodeAnnounceRoomResult
  );
  notify(result.eventId, { groupId, kind: "assignment_room_opened" });
}

function announceRoomToGroup(
  input: CreateRoomInput,
  view: RoomView
): void {
  if (input.groupTarget.kind !== "existing") return;
  void announceRoom(view.room.id, input.groupTarget.groupId).catch(() => undefined);
}

export async function createRoomWith(
  input: CreateRoomInput,
  request: (roomId: string, joinToken: string) => Promise<RoomView>,
): Promise<RoomView> {
  const roomId = randomUuid();
  const joinToken = randomToken("armj1");
  writeCredentials(roomId, { joinToken });
  const attempt = useRoomStore.getState().beginRead(roomId);
  const authGeneration = getAuthGeneration();
  try {
    const view = await request(roomId, joinToken);
    if (getAuthGeneration() !== authGeneration) throw new RequestError("unauthenticated");
    publish(view, attempt, authGeneration);
    announceRoomToGroup(input, view);
    return view;
  } catch (error) {
    if (getAuthGeneration() !== authGeneration) throw new RequestError("unauthenticated");
    if (mayBeLostResponse(error)) {
      const recovered = await loadRoom(roomId).catch(() => null);
      if (recovered) {
        announceRoomToGroup(input, recovered);
        return recovered;
      }
      throw error;
    }
    clearRoomAccess(roomId);
    throw error;
  }
}

export async function joinRoom(
  input: JoinRoomInput
): Promise<RoomView> {
  if (!JOIN_TOKEN.test(input.joinToken)) throw new RequestError("invalid_token");
  const prior = readCredentials(input.roomId);
  if (prior.memberToken) return loadRoomAsMember(input.roomId);
  if (prior.roomKey === undefined || prior.inviteToken !== input.joinToken) {
    throw new RequestError("invalid_token");
  }
  const roomKey = fromBase64Url(prior.roomKey);
  const account = await getRoomJoinAccount();
  const person: RoomPersonV1 = account === null
    ? { v: 1, displayName: personDisplayName(input.displayName), avatarUrl: null }
    : await accountPerson();
  const participantId = randomUuid();
  const memberToken = randomToken("armm1");
  const personCt = await sealPerson(input.roomId, participantId, roomKey, person);
  writeCredentials(input.roomId, {
    joinToken: input.joinToken,
    memberToken,
    roomKey: prior.roomKey,
  });
  const attempt = useRoomStore.getState().beginRead(input.roomId);
  const authGeneration = getAuthGeneration();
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
      decodeSealedRoomView
    );
    if (getAuthGeneration() !== authGeneration) throw new RequestError("unauthenticated");
    const view = await openRoomView(input.roomId, wire, roomKey);
    writeCredentials(input.roomId, { memberToken, roomKey: prior.roomKey });
    publish(view, attempt, authGeneration);
    return view;
  } catch (error) {
    if (getAuthGeneration() !== authGeneration) throw new RequestError("unauthenticated");
    if (mayBeLostResponse(error)) {
      const recovered = await loadRoomAsMember(input.roomId).catch(
        () => null
      );
      if (recovered) {
        if (getAuthGeneration() !== authGeneration) throw new RequestError("unauthenticated");
        writeCredentials(input.roomId, { memberToken, roomKey: prior.roomKey });
        return recovered;
      }
      throw error;
    }
    clearRoomAccess(input.roomId);
    writeCredentials(input.roomId, prior);
    throw error;
  }
}

export async function enterGroupRoom(
  input: EnterGroupRoomInput
): Promise<void> {
  const authGeneration = getAuthGeneration();
  const markJoined = () => {
    if (getAuthGeneration() !== authGeneration) return;
    useAppStore
      .getState()
      .markOpenAssignmentRoomJoined(input.groupId, input.roomId);
  };
  const existingMemberToken = readCredentials(input.roomId).memberToken;
  if (existingMemberToken) {
    try {
      const wire = await rpc(
        "refresh_assignment_room_member",
        { p_room_id: input.roomId, p_member_token: existingMemberToken },
        decodeSealedRoomView
      );
      await openRoomWire(input.roomId, wire);
      markJoined();
      return;
    } catch (error) {
      if (getAuthGeneration() !== authGeneration) throw new RequestError("unauthenticated");
      if (!(error instanceof RequestError && error.code === "invalid_token")) {
        throw error;
      }
      forgetRoomMemberToken(input.roomId);
    }
  }
  if ((await getRoomJoinAccount()) === null) throw new RequestError("unauthenticated");
  const roomKey = await readRoomKey(input.roomId, "participant");
  const participantId = randomUuid();
  const memberToken = randomToken("armm1");
  const personCt = await sealPerson(input.roomId, participantId, roomKey, await accountPerson());
  writeCredentials(input.roomId, {
    ...readCredentials(input.roomId),
    memberToken,
  });
  try {
    const wire = await rpc(
      "enter_group_assignment_room",
      {
        p_room_id: input.roomId,
        p_member_token: memberToken,
        p_participant_id: participantId,
        p_person_ct: toPgBytea(personCt),
      },
      decodeSealedRoomView
    );
    if (getAuthGeneration() !== authGeneration) throw new RequestError("unauthenticated");
    await openRoomView(input.roomId, wire, roomKey);
    writeCredentials(input.roomId, {
      ...readCredentials(input.roomId),
      memberToken,
    });
    markJoined();
  } catch (error) {
    if (getAuthGeneration() !== authGeneration) throw new RequestError("unauthenticated");
    if (
      error instanceof RequestError &&
      ENTER_REFRESH_GROUP_CODES[error.code] === true
    ) {
      if (error.code === "invalid_token" && getAuthGeneration() === authGeneration) {
        useAppStore
          .getState()
          .setAssignmentRoomAccess([{ roomId: input.roomId, access: "removed" }]);
      }
      void loadGroup(input.groupId).catch(() => undefined);
    }
    if (mayBeLostResponse(error)) {
      const recovered = await rpc(
        "refresh_assignment_room_member",
        { p_room_id: input.roomId, p_member_token: memberToken },
        decodeSealedRoomView
      ).catch(() => null);
      if (getAuthGeneration() !== authGeneration) throw new RequestError("unauthenticated");
      if (recovered !== null) {
        await openRoomView(input.roomId, recovered, roomKey);
        writeCredentials(input.roomId, {
          ...readCredentials(input.roomId),
          memberToken,
        });
        markJoined();
        return;
      }
      throw error;
    }
    forgetRoomMemberToken(input.roomId);
    throw error;
  }
}

async function readRoom(
  roomId: string,
  refreshMember: boolean
): Promise<RoomView> {
  const store = useRoomStore.getState();
  const attempt = store.beginRead(roomId);
  const authGeneration = getAuthGeneration();
  try {
    const memberToken = readCredentials(roomId).memberToken ?? null;
    const wire = refreshMember
      ? await rpc(
          "refresh_assignment_room_member",
          { p_room_id: roomId, p_member_token: memberToken ?? "" },
          decodeSealedRoomView
        )
      : await rpc(
          "get_assignment_room",
          { p_room_id: roomId, p_member_token: memberToken as string },
          decodeSealedRoomView
        );
    const view = await openRoomWire(roomId, wire);
    publish(view, attempt, authGeneration);
    return view;
  } catch (error) {
    if (getAuthGeneration() !== authGeneration) throw new RequestError("unauthenticated");
    if (error instanceof RequestError && error.code === "invalid_token") {
      clearRoomAccess(roomId);
    } else {
      useRoomStore.getState().fail(roomId, errorCode(error), attempt);
    }
    throw error;
  }
}

export function loadRoom(roomId: string): Promise<RoomView> {
  return readRoom(roomId, false);
}

export function loadRoomAsMember(roomId: string): Promise<RoomView> {
  if (!readCredentials(roomId).memberToken) {
    return Promise.reject(new RequestError("invalid_token"));
  }

  return readRoom(roomId, true);
}

export async function setRoomClaim(
  input: SetAssignmentClaimInput
): Promise<RoomView> {
  const store = useRoomStore.getState();
  if (!store.beginItemMutation(input.roomId, input.itemId)) {
    throw new RequestError("item_unavailable");
  }
  try {
    return await mutateRoom(input.roomId, () =>
      rpc(
        "set_assignment_room_claim",
        {
          p_room_id: input.roomId,
          p_member_token: (readCredentials(input.roomId).memberToken ?? null) as string,
          p_item_id: input.itemId,
          p_participant_id: input.participantId,
          p_expected_item_revision: input.expectedItemRevision,
          p_ticks: input.ticks,
        },
        decodeSealedRoomView
      )
    );
  } finally {
    useRoomStore.getState().endItemMutation(input.roomId, input.itemId);
  }
}

export async function setRoomItemClaims(
  input: SetAssignmentItemClaimsInput
): Promise<RoomView> {
  const store = useRoomStore.getState();
  if (!store.beginItemMutation(input.roomId, input.itemId)) {
    throw new RequestError("item_unavailable");
  }
  try {
    return await mutateRoom(input.roomId, () =>
      rpc(
        "set_assignment_room_item_claims",
        {
          p_room_id: input.roomId,
          p_item_id: input.itemId,
          p_expected_item_revision: input.expectedItemRevision,
          p_claims: input.shares.map(({ participantId, ticks }) => ({
            participantId,
            ticks,
          })),
        },
        decodeSealedRoomView
      )
    );
  } finally {
    useRoomStore.getState().endItemMutation(input.roomId, input.itemId);
  }
}

export async function setRoomShareMember(
  input: SetAssignmentShareMemberInput
): Promise<RoomView> {
  const store = useRoomStore.getState();
  if (!store.beginItemMutation(input.roomId, input.itemId)) {
    throw new RequestError("item_unavailable");
  }
  try {
    return await mutateRoom(input.roomId, () =>
      rpc(
        "set_assignment_room_share_member",
        {
          p_room_id: input.roomId,
          p_member_token: (readCredentials(input.roomId).memberToken ?? null) as string,
          p_item_id: input.itemId,
          p_participant_id: input.participantId,
          p_member: input.member,
        },
        decodeSealedRoomView
      )
    );
  } finally {
    useRoomStore.getState().endItemMutation(input.roomId, input.itemId);
  }
}

export async function setRoomItemSplitMode(
  input: SetAssignmentItemSplitModeInput
): Promise<RoomView> {
  const store = useRoomStore.getState();
  if (!store.beginItemMutation(input.roomId, input.itemId)) {
    throw new RequestError("item_unavailable");
  }
  try {
    return await mutateRoom(input.roomId, () =>
      rpc(
        "set_assignment_room_item_split_mode",
        {
          p_room_id: input.roomId,
          p_item_id: input.itemId,
          p_expected_item_revision: input.expectedItemRevision,
          p_split_mode: input.splitMode,
        },
        decodeSealedRoomView
      )
    );
  } finally {
    useRoomStore.getState().endItemMutation(input.roomId, input.itemId);
  }
}

export async function splitRoomLeftovers(
  input: SplitAssignmentLeftoversInput
): Promise<RoomView> {
  return mutateRoom(input.roomId, () =>
    rpc(
      "split_assignment_room_leftovers",
      {
        p_room_id: input.roomId,
        p_items: input.items.map(({ itemId, expectedItemRevision }) => ({ itemId, expectedItemRevision })),
        p_participant_ids: input.participantIds,
      },
      decodeSealedRoomView
    )
  );
}

export async function setRoomParticipantDone(
  input: { roomId: string; done: boolean }
): Promise<RoomView> {
  const memberToken = readCredentials(input.roomId).memberToken;
  if (!memberToken) throw new RequestError("invalid_token");
  return mutateRoom(input.roomId, () =>
    rpc(
      "set_assignment_room_participant_done",
      {
        p_room_id: input.roomId,
        p_member_token: memberToken,
        p_done: input.done,
      },
      decodeSealedRoomView
    )
  );
}

export async function rotateJoin(
  roomId: string
): Promise<RoomView> {
  const auth = getAuthGeneration();
  const credentials = readCredentials(roomId);
  const joinToken = randomToken("armj1");
  writeCredentials(roomId, { ...credentials, joinToken });
  try {
    return await mutateRoom(roomId, () =>
      rpc(
        "rotate_assignment_room_join",
        { p_room_id: roomId, p_join_token: joinToken },
        decodeSealedRoomView
      )
    );
  } catch (error) {
    if (getAuthGeneration() !== auth) throw new RequestError("unauthenticated");
    if (mayBeLostResponse(error)) {
      const recovered = await loadRoom(roomId).catch(() => null);
      if (recovered) return recovered;
      throw error;
    }
    writeCredentials(roomId, credentials);
    throw error;
  }
}

export async function removeRoomParticipant(
  input: RemoveRoomParticipantInput
): Promise<RoomView> {
  const credentials = readCredentials(input.roomId);
  const joinToken = randomToken("armj1");
  writeCredentials(input.roomId, { ...credentials, joinToken });
  try {
    return await mutateRoom(input.roomId, () =>
      rpc(
        "remove_assignment_room_participant",
        {
          p_room_id: input.roomId,
          p_participant_id: input.participantId,
          p_expected_revision: input.expectedRevision,
          p_join_token: joinToken,
        },
        decodeSealedRoomView
      )
    );
  } catch (error) {
    if (mayBeLostResponse(error)) {
      const recovered = await loadRoom(input.roomId).catch(() => null);
      if (recovered) return recovered;
      throw error;
    }
    writeCredentials(input.roomId, credentials);
    throw error;
  }
}

export function closeRoom(
  input: RoomRevisionInput
): Promise<RoomView> {
  return mutateRoom(input.roomId, () =>
    rpc(
      "close_assignment_room",
      { p_room_id: input.roomId, p_expected_revision: input.expectedRevision },
      decodeSealedRoomView
    )
  );
}

export async function cancelRoom(
  input: RoomRevisionInput
): Promise<RoomView> {
  const view = await mutateRoom(input.roomId, () =>
    rpc(
      "cancel_assignment_room",
      { p_room_id: input.roomId, p_expected_revision: input.expectedRevision },
      decodeSealedRoomView
    )
  );
  forgetRoomCredentials(input.roomId);
  return view;
}
