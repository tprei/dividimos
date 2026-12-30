import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomView, OpenRoom } from "@/rooms/domain/room";
import type * as BootstrapModule from "@/account/application/start-up";
import { RequestError } from "@/shared/kernel/request-error";
import type * as LedgerWriteModule from "@/expenses/application/append-expense";
import type * as LedgerWriteCommonModule from "@/ledger/application/append-fact";
import type * as SealedRoomViewModule from "@/rooms/infrastructure/open-room-view";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  loadGroup: vi.fn(() => Promise.resolve()),
  notify: vi.fn(),
  ensureSessionAccountKeys: vi.fn(async () => {}),
  unlockedAccount: vi.fn(async () => {}),
  loadGroupKeys: vi.fn(async () => {}),
  adoptGroupKeyring: vi.fn(),
  currentEpochKey: vi.fn(),
  identitiesFor: vi.fn(),
  newGroupKeyring: vi.fn(),
  storedEpochsForUse: vi.fn(),
  withCurrentEpoch: vi.fn(),
  wrapEpochsFor: vi.fn(),
  readRoomKey: vi.fn(),
  roomAccount: vi.fn(),
  loadLedger: vi.fn(),
  confirmExpenseVersion: vi.fn(),
  expenseVersionArgs: vi.fn(),
  readGroup: vi.fn(),
  importAeadKey: vi.fn(),
  sealRoomOwnerKey: vi.fn(),
  sealRoomGroupKey: vi.fn(),
  sealRoomGuestKeyring: vi.fn(),
  sealRoomBill: vi.fn(),
  openRoomBill: vi.fn(),
  planRoomFinalize: vi.fn(),
  sealExpenseVersion: vi.fn(),
  encodeMoneyV1: vi.fn(),
  validateExpenseVersion: vi.fn(),
  getSession: vi.fn(),
  startUp: vi.fn(),
  sealRoomPerson: vi.fn(),
  openSealedRoomView: vi.fn(),
}));

vi.mock("@/shared/backend/rpc", () => ({
  getSupabase: () => ({ auth: { getSession: mocks.getSession } }),
  rpc: mocks.rpc,
}));
vi.mock("@/notifications/application/announce-event", () => ({ notify: mocks.notify }));
vi.mock("@/keys/application/unlock-account", () => ({
  ensureSessionAccountKeys: mocks.ensureSessionAccountKeys,
  unlockedAccount: mocks.unlockedAccount,
}));
vi.mock("@/keys/application/load-group-keys", () => ({
  currentEpochKey: mocks.currentEpochKey,
  loadGroupKeys: mocks.loadGroupKeys,
}));
vi.mock("@/keys/application/wrap-epochs", () => ({
  wrapEpochsFor: mocks.wrapEpochsFor,
}));
vi.mock("@/keys/application/epoch-keys", () => ({
  storedEpochsForUse: mocks.storedEpochsForUse,
}));
vi.mock("@/keys/application/rotate-group-key", () => ({
  newGroupKeyring: mocks.newGroupKeyring,
  withCurrentEpoch: mocks.withCurrentEpoch,
}));
vi.mock("@/keys/application/share-group-key", () => ({
  adoptGroupKeyring: mocks.adoptGroupKeyring,
}));
vi.mock("@/keys/application/trusted-keys", () => ({
  identitiesFor: mocks.identitiesFor,
}));
vi.mock("@/rooms/application/read-room-key", () => ({
  readRoomKey: mocks.readRoomKey,
  roomAccount: mocks.roomAccount,
}));
vi.mock("@/ledger/application/load-ledger", () => ({
  loadLedger: mocks.loadLedger,
}));
vi.mock("@/expenses/application/append-expense", async (importOriginal) => ({
  ...(await importOriginal<typeof LedgerWriteModule>()),
  confirmExpenseVersion: mocks.confirmExpenseVersion,
}));
vi.mock("@/ledger/application/append-fact", async (importOriginal) => ({
  ...(await importOriginal<typeof LedgerWriteCommonModule>()),
  confirmAcknowledgedWrite: (_auth: number, confirm: () => Promise<unknown>) => confirm(),
}));
vi.mock("@/ledger/infrastructure/append-wire", () => ({
  expenseVersionArgs: mocks.expenseVersionArgs,
}));
vi.mock("@/groups/application/read-group", () => ({
  readGroup: mocks.readGroup,
}));
vi.mock("@/groups/application/load-group", () => ({
  loadGroup: mocks.loadGroup,
}));
vi.mock("@/keys/infrastructure/encryption", async () => ({
  ...(await vi.importActual<typeof AeadModule>("@/keys/infrastructure/encryption")),
  importAeadKey: mocks.importAeadKey,
}));
vi.mock("@/rooms/infrastructure/room-key", async () => ({
  ...(await vi.importActual<typeof RoomKeyModule>("@/rooms/infrastructure/room-key")),
  sealRoomGroupKey: mocks.sealRoomGroupKey,
  sealRoomGuestKeyring: mocks.sealRoomGuestKeyring,
  sealRoomOwnerKey: mocks.sealRoomOwnerKey,
}));
vi.mock("@/rooms/infrastructure/room-bill-format", async () => ({
  ...(await vi.importActual<typeof RoomBillModule>("@/rooms/infrastructure/room-bill-format")),
  openRoomBill: mocks.openRoomBill,
  sealRoomBill: mocks.sealRoomBill,
}));
vi.mock("@/rooms/domain/room-bill", async () => ({
  ...(await vi.importActual<typeof AssignmentRoomBillModule>("@/rooms/domain/room-bill")),
  planRoomFinalize: mocks.planRoomFinalize,
}));
vi.mock("@/ledger/infrastructure/fact-envelope", async () => ({
  ...(await vi.importActual<typeof EnvelopeModule>("@/ledger/infrastructure/fact-envelope")),
  sealExpenseVersion: mocks.sealExpenseVersion,
}));
vi.mock("@/ledger/domain/fact-codec", async () => ({
  ...(await vi.importActual<typeof CodecModule>("@/ledger/domain/fact-codec")),
  encodeMoneyV1: mocks.encodeMoneyV1,
}));
vi.mock("@/ledger/domain/fact-rules", async () => ({
  ...(await vi.importActual<typeof ValidateModule>("@/ledger/domain/fact-rules")),
  validateExpenseVersion: mocks.validateExpenseVersion,
}));

vi.mock("@/account/application/start-up", async (importOriginal) => ({
  ...(await importOriginal<typeof BootstrapModule>()),
  startUp: mocks.startUp,
}));

vi.mock("@/rooms/infrastructure/open-room-view", async (importOriginal) => ({
  ...(await importOriginal<typeof SealedRoomViewModule>()),
  openSealedRoomView: mocks.openSealedRoomView,
}));

vi.mock("@/rooms/infrastructure/room-draft-format", async () => ({
  ...(await vi.importActual<typeof RoomDraftModule>("@/rooms/infrastructure/room-draft-format")),
  sealRoomPerson: mocks.sealRoomPerson,
}));

import { rotateRoomJoin } from "./rotate-invite";
import { cancelRoom } from "./close-room";
import { setRoomParticipantDone } from "./mark-done";
import { splitRoomLeftovers } from "./divide-leftovers";
import { setRoomClaim, setRoomItemClaims, setRoomItemSplitMode, setRoomShareMember } from "./claim-item";
import { enterGroupRoom } from "./enter-group-room";
import { joinRoom } from "./join-room";
import { clearRoomAccess, loadRoom } from "./load-room";
import { resetRoomRuntime } from "./reset-rooms";
import { localJoinToken, getRoomKeyBytes, getRoomMemberToken, roomInviteToken } from "../infrastructure/room-credentials";
import { type CreateRoomInput } from "../domain/room";
import { finalizeRoom } from "./finalize-room";
import { createRoom } from "@/rooms/application/open-room";
import { claimRoomGuest } from "./claim-room-guest";
import { loadRoomCompletion } from "./load-room-completion";

import { useRoomStore } from "@/rooms/application/room-store";
import { useAppStore } from "@/store/app-store";
import { emptyGroupLedgerState } from "@/ledger/domain/fold";
import { DELETED_TOMBSTONE_NAME } from "@/people/domain/display-name";
import type * as AeadModule from "@/keys/infrastructure/encryption";
import type * as RoomDraftModule from "@/rooms/infrastructure/room-draft-format";
import type * as RoomKeyModule from "@/rooms/infrastructure/room-key";
import type * as RoomBillModule from "@/rooms/infrastructure/room-bill-format";
import type * as AssignmentRoomBillModule from "@/rooms/domain/room-bill";
import type * as EnvelopeModule from "@/ledger/infrastructure/fact-envelope";
import type * as CodecModule from "@/ledger/domain/fact-codec";
import type * as ValidateModule from "@/ledger/domain/fact-rules";
import { startNewSession } from "@/shared/backend/session";

const ROOM_ID = "00000000-0000-4000-8000-000000000001";
const ITEM_ID = "00000000-0000-4000-8000-000000000002";
const PARTICIPANT_ID = "00000000-0000-4000-8000-000000000003";
const JOIN_TOKEN = `armj1_${"A".repeat(43)}`;
const OTHER_ROOM_ID = "00000000-0000-4000-8000-000000000009";
const HOST_ID = "00000000-0000-4000-8000-0000000000a1";
const MEMBER_ID = "00000000-0000-4000-8000-0000000000a2";
const JOINER_ID = "00000000-0000-4000-8000-0000000000a3";
const GUEST_ID = "00000000-0000-4000-8000-0000000000b1";
const KEY = new Uint8Array(32);
const { importAeadKey: importRealAeadKey } = await vi.importActual<typeof AeadModule>("@/keys/infrastructure/encryption");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function view(
  revision: number,
  status: "open" | "cancelled" = "open",
  roomId = ROOM_ID,
): RoomView {
  return {
    role: "participant",
    room: {
      id: roomId,
      revision,
      title: "Almoço",
      status,
      occurredOn: "2026-09-19",
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      discountCents: 0,
      totalCents: 100,
      selfParticipantId: PARTICIPANT_ID,
      items: [
        {
          id: ITEM_ID,
          ordinal: 0,
          revision,
          description: "Prato",
          quantityMilliunits: 1_000,
          unitPriceCents: 100,
          totalPriceCents: 100,
          splitMode: "per_unit",
        },
      ],
      participants: [],
      claims: [],
      topic: `assignment:${roomId}:${"B".repeat(43)}`,
    },
  };
}

function hostView(revision: number, status: "open" | "cancelled" = "open", roomId = ROOM_ID) {
  return {
    role: "host",
    room: view(revision, status, roomId).room,
    groupTarget: { kind: "existing", groupId: "group-1" },
    participantRefs: [],
  };
}

// Sealed bytes as Postgres hex; the mocked open never decrypts them.
const SEALED_CT = "\\x01";

function sealedSnapshot(revision: number, status: "open" | "cancelled" = "open", roomId = ROOM_ID) {
  return {
    id: roomId,
    revision,
    status,
    headerCt: SEALED_CT,
    summaryCt: SEALED_CT,
    selfParticipantId: PARTICIPANT_ID,
    items: [{ id: ITEM_ID, ordinal: 0, revision, quantityMilliunits: 1_000, ct: SEALED_CT, splitMode: "per_unit" }],
    participants: [],
    claims: [],
    topic: `assignment:${roomId}:${"B".repeat(43)}`,
  };
}

function sealedWire(revision: number, status: "open" | "cancelled" = "open", roomId = ROOM_ID) {
  return { role: "participant", room: sealedSnapshot(revision, status, roomId) };
}

function sealedHostWire(
  revision: number,
  groupTarget: { kind: "existing"; groupId: string } | { kind: "new" } = {
    kind: "existing",
    groupId: "group-1",
  },
) {
  return { role: "host", room: sealedSnapshot(revision), groupTarget, participantRefs: [] };
}

function decodeWire(decode: (raw: unknown) => unknown, raw: unknown): unknown {
  const decoded = decode(raw) as { ok: boolean; value?: unknown };
  if (!decoded.ok) throw new Error("fixture failed decoding");
  return decoded.value;
}

function decodeThrough(raw: unknown) {
  return async (_name: string, _args: unknown, decode: (raw: unknown) => unknown) =>
    decodeWire(decode, raw);
}

function replyBy(replies: Record<string, unknown>) {
  return async (
    name: string,
    args: unknown,
    decode: (raw: unknown) => unknown,
  ) => {
    if (!(name in replies)) throw new Error(`unexpected rpc ${name}`);
    return decodeThrough(replies[name])(name, args, decode);
  };
}

function finalizePlan(participants: unknown[]) {
  return {
    bill: {},
    participantIndexes: [],
    money: { participants },
    content: {},
    bindings: [],
  };
}

function createInput(
  groupTarget: CreateRoomInput["groupTarget"],
): CreateRoomInput {
  return {
    groupTarget,
    header: {
      title: "Almoço",
      occurredOn: "2026-09-19",
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      discountCents: 0,
    },
    items: [{ description: "Pão", quantityMilliunits: 1000, unitPriceCents: 1000, totalPriceCents: 1000, splitMode: "per_unit" }],
    participants: [{ id: PARTICIPANT_ID, displayName: "Ana", userId: null }],
  };
}

function signIn(): void {
  mocks.getSession.mockResolvedValue({
    data: { session: { user: { id: JOINER_ID } } },
    error: null,
  });
  useAppStore.setState({
    me: {
      id: JOINER_ID,
      handle: "bia",
      name: "Bia",
      avatarUrl: null,
      email: "bia@example.com",
      isBot: false,
      onboarded: true,
      notificationPreferences: {},
    },
  });
}

describe("assignment room sync", () => {
  beforeEach(() => {
    mocks.ensureSessionAccountKeys.mockReset();
    mocks.loadGroupKeys.mockReset();
    mocks.currentEpochKey
      .mockReset()
      .mockResolvedValue({ epoch: 1, key: KEY });
    mocks.identitiesFor.mockReset().mockResolvedValue(new Map());
    mocks.storedEpochsForUse
      .mockReset()
      .mockImplementation((_groupId: string, epochs: number[]) =>
        Promise.resolve(epochs),
      );
    mocks.withCurrentEpoch
      .mockReset()
      .mockImplementation((_groupId: string, run: () => unknown) => run());
    mocks.wrapEpochsFor.mockReset().mockResolvedValue([]);
    mocks.readRoomKey.mockReset().mockResolvedValue(KEY);
    mocks.roomAccount.mockReset().mockReturnValue({
      userId: HOST_ID,
      generation: 1,
      signingKey: KEY,
      selfDataKey: KEY,
    });
    mocks.loadLedger.mockReset().mockResolvedValue({
      state: emptyGroupLedgerState("group-1"),
      blockedAtSeq: null,
    });
    mocks.confirmExpenseVersion.mockReset().mockResolvedValue(undefined);
    mocks.expenseVersionArgs.mockReset().mockReturnValue({});
    mocks.readGroup.mockReset().mockResolvedValue(undefined);
    mocks.importAeadKey.mockReset().mockImplementation(importRealAeadKey);
    mocks.sealRoomOwnerKey.mockReset().mockReturnValue(new Uint8Array([5]));
    mocks.sealRoomGroupKey.mockReset().mockReturnValue(new Uint8Array([6]));
    mocks.sealRoomGuestKeyring.mockReset().mockReturnValue(new Uint8Array([3]));
    mocks.sealRoomBill.mockReset().mockReturnValue(new Uint8Array([4]));
    mocks.openRoomBill
      .mockReset()
      .mockReturnValue({ bill: { participants: [] }, participantIndexes: [] });
    mocks.planRoomFinalize.mockReset().mockReturnValue(finalizePlan([]));
    mocks.sealExpenseVersion.mockReset().mockReturnValue({});
    mocks.encodeMoneyV1.mockReset().mockReturnValue("{}");
    mocks.validateExpenseVersion.mockReset().mockReturnValue({ ok: true });
    localStorage.clear();

    mocks.rpc.mockReset();
    mocks.loadGroup.mockReset();
    mocks.getSession.mockReset().mockResolvedValue({ data: { session: null }, error: null });
    mocks.startUp.mockReset().mockResolvedValue(undefined);
    mocks.sealRoomPerson.mockReset().mockResolvedValue(new Uint8Array([1]));
    mocks.openSealedRoomView.mockReset().mockImplementation(async (wire) => {
      const { revision, status, id } = wire.room;
      return wire.role === "host" ? hostView(revision, status, id) : view(revision, status, id);
    });
    mocks.notify.mockReset();
    useAppStore.getState().reset();
    resetRoomRuntime();
  });

  it("persists a minted member capability before dispatch and consumes the join secret", async () => {
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: KEY });
    mocks.rpc.mockImplementation(
      async (_name, args: { p_room_id: string; p_member_token: string }, decode) => {
        expect(getRoomMemberToken(args.p_room_id)).toBe(args.p_member_token);
        return decodeWire(decode, sealedWire(2));
      }
    );

    await joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Bia" });

    expect(getRoomMemberToken(ROOM_ID)).toMatch(
      /^armm1_[A-Za-z0-9_-]{43}$/
    );
    const stored = localStorage.getItem(`dividimos.assignment-room.${ROOM_ID}`);
    expect(stored).not.toContain(JOIN_TOKEN);
    expect(useRoomStore.getState().rooms[ROOM_ID].view?.room.topic).toBeNull();
  });

  it("fails before dispatch when room-scoped persistence fails", async () => {
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: KEY });
    const setItem = vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });

    await expect(
      joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Bia" })
    ).rejects.toMatchObject({ code: "invalid_token" });
    expect(mocks.rpc).not.toHaveBeenCalled();
    setItem.mockRestore();
  });

  it("removes denied room state even when credential storage cleanup fails", () => {
    useRoomStore.getState().install(view(2));
    const removeItem = vi
      .spyOn(window.localStorage, "removeItem")
      .mockImplementation(() => {
        throw new Error("storage blocked");
      });

    expect(() => clearRoomAccess(ROOM_ID)).toThrow();
    expect(useRoomStore.getState().rooms[ROOM_ID]).toBeUndefined();
    removeItem.mockRestore();
  });

  it("fails before dispatch when secure randomness is unavailable", async () => {
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: KEY });
    const getRandomValues = vi
      .spyOn(globalThis.crypto, "getRandomValues")
      .mockImplementation(() => {
        throw new Error("secure randomness unavailable");
      });

    await expect(
      joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Bia" })
    ).rejects.toMatchObject({ code: "invalid_token" });
    expect(mocks.rpc).not.toHaveBeenCalled();
    getRandomValues.mockRestore();
  });

  it("recovers a lost join response with the persisted member capability", async () => {
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: KEY });
    mocks.rpc
      .mockRejectedValueOnce(new RequestError("network"))
      .mockImplementationOnce(decodeThrough(sealedWire(2)));

    await expect(
      joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Bia" })
    ).resolves.toEqual(view(2));

    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      "join_assignment_room",
      "refresh_assignment_room_member",
    ]);
    expect(getRoomMemberToken(ROOM_ID)).toMatch(
      /^armm1_[A-Za-z0-9_-]{43}$/
    );
  });

  it("refreshes an existing membership instead of replacing its capability", async () => {
    const memberToken = `armm1_${"D".repeat(43)}`;
    localStorage.setItem(
      `dividimos.assignment-room.${ROOM_ID}`,
      JSON.stringify({ memberToken })
    );
    mocks.rpc.mockImplementation(decodeThrough(sealedWire(3)));

    await joinRoom({
      roomId: ROOM_ID,
      joinToken: JOIN_TOKEN,
      displayName: "Outro nome",
    });

    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      "refresh_assignment_room_member",
    ]);
    expect(getRoomMemberToken(ROOM_ID)).toBe(memberToken);
  });

  it("joins on the next try after both requests failed offline, asking for the same seat", async () => {
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: KEY });
    mocks.rpc
      .mockRejectedValueOnce(new RequestError("network"))
      .mockRejectedValueOnce(new RequestError("network"))
      .mockImplementationOnce(decodeThrough(sealedWire(2)));

    await expect(
      joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Zilda" })
    ).rejects.toMatchObject({ code: "network" });
    await expect(
      joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Zilda" })
    ).resolves.toEqual(view(2));

    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      "join_assignment_room",
      "refresh_assignment_room_member",
      "join_assignment_room",
    ]);
    const [first, , retry] = mocks.rpc.mock.calls.map(([, args]) => args);
    expect(first.p_member_token).toMatch(/^armm1_[A-Za-z0-9_-]{43}$/);
    expect(retry).toMatchObject({ p_join_token: JOIN_TOKEN, p_member_token: first.p_member_token });
    expect(roomInviteToken(ROOM_ID)).toBeNull();
  });

  it("asks for the same seat when the server has not seen the lost join yet", async () => {
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: KEY });
    mocks.rpc
      .mockRejectedValueOnce(new RequestError("network"))
      .mockRejectedValueOnce(new RequestError("invalid_token"))
      .mockImplementationOnce(decodeThrough(sealedWire(2)));

    await expect(
      joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Zilda" })
    ).rejects.toMatchObject({ code: "network" });
    await expect(
      joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Zilda" })
    ).resolves.toEqual(view(2));

    const [first, , retry] = mocks.rpc.mock.calls;
    expect(retry?.[0]).toBe("join_assignment_room");
    expect(retry?.[1].p_member_token).toBe(first?.[1].p_member_token);
  });

  it("asks for the same seat after an answer it could not read", async () => {
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: KEY });
    mocks.rpc
      .mockRejectedValueOnce(new RequestError("network"))
      .mockRejectedValueOnce(new RequestError("network"))
      .mockRejectedValueOnce(new RequestError("invalid_wire"))
      .mockImplementationOnce(decodeThrough(sealedWire(2)));
    const join = () => joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Zilda" });

    await expect(join()).rejects.toMatchObject({ code: "network" });
    await expect(join()).rejects.toMatchObject({ code: "invalid_wire" });
    await expect(join()).resolves.toEqual(view(2));

    const joins = mocks.rpc.mock.calls.filter(([name]) => name === "join_assignment_room");
    expect(joins).toHaveLength(3);
    expect(new Set(joins.map(([, args]) => args.p_member_token)).size).toBe(1);
  });

  it("asks for a new seat with the same link after the server refuses the old one", async () => {
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: KEY });
    mocks.rpc
      .mockRejectedValueOnce(new RequestError("invalid_token"))
      .mockImplementationOnce(decodeThrough(sealedWire(2)));
    const join = () => joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Zilda" });

    await expect(join()).rejects.toMatchObject({ code: "invalid_token" });
    await expect(join()).resolves.toEqual(view(2));

    const [refused, accepted] = mocks.rpc.mock.calls;
    expect(accepted?.[0]).toBe("join_assignment_room");
    expect(accepted?.[1].p_member_token).not.toBe(refused?.[1].p_member_token);
  });

  it("opens the seat it already has when another tab stored a newer link", async () => {
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: KEY });
    mocks.rpc.mockRejectedValueOnce(new RequestError("network")).mockRejectedValueOnce(new RequestError("network"));
    const join = () => joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Zilda" });
    await expect(join()).rejects.toMatchObject({ code: "network" });
    roomInviteToken(ROOM_ID, { joinToken: `armj1_${"N".repeat(43)}`, roomKey: KEY });

    mocks.rpc.mockImplementationOnce(decodeThrough(sealedWire(2)));
    await expect(join()).resolves.toEqual(view(2));

    expect(mocks.rpc.mock.calls[2]?.[0]).toBe("refresh_assignment_room_member");
  });

  it("goes back to the invite when a reload finds that the join never arrived", async () => {
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: KEY });
    mocks.rpc.mockRejectedValue(new RequestError("network"));
    await expect(
      joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Zilda" })
    ).rejects.toMatchObject({ code: "network" });

    mocks.rpc.mockReset().mockRejectedValueOnce(new RequestError("invalid_token"));
    await expect(loadRoom(ROOM_ID)).rejects.toMatchObject({ code: "invalid_token" });

    expect(getRoomMemberToken(ROOM_ID)).toBeNull();
    expect(roomInviteToken(ROOM_ID)).toBe(JOIN_TOKEN);
    mocks.rpc.mockImplementationOnce(decodeThrough(sealedWire(2)));
    await expect(
      joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Zilda" })
    ).resolves.toEqual(view(2));
  });

  it("opens the room on reload when only the answer of the join was lost", async () => {
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: KEY });
    mocks.rpc.mockRejectedValue(new RequestError("network"));
    await expect(
      joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Zilda" })
    ).rejects.toMatchObject({ code: "network" });
    const seat = getRoomMemberToken(ROOM_ID);

    mocks.rpc.mockReset().mockImplementationOnce(decodeThrough(sealedWire(2)));
    await expect(loadRoom(ROOM_ID)).resolves.toEqual(view(2));

    expect(seat).toMatch(/^armm1_[A-Za-z0-9_-]{43}$/);
    expect(getRoomMemberToken(ROOM_ID)).toBe(seat);
    expect(roomInviteToken(ROOM_ID)).toBeNull();
  });

  it("lets a removed guest in with the new link the host sent", async () => {
    const stored = { memberToken: `armm1_${"D".repeat(43)}`, roomKey: "A".repeat(43) };
    localStorage.setItem(`dividimos.assignment-room.${ROOM_ID}`, JSON.stringify(stored));
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: KEY });
    mocks.rpc.mockRejectedValueOnce(new RequestError("invalid_token"));
    await expect(loadRoom(ROOM_ID)).rejects.toMatchObject({ code: "invalid_token" });

    mocks.rpc.mockImplementationOnce(decodeThrough(sealedWire(5)));
    await expect(
      joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Zuleica" })
    ).resolves.toEqual(view(5));

    const joined = mocks.rpc.mock.calls[1];
    expect(joined?.[0]).toBe("join_assignment_room");
    expect(joined?.[1].p_member_token).not.toBe(stored.memberToken);
  });

  it("joins with the key of the new link, not the one the failed try had stored", async () => {
    const newLink = `armj1_${"N".repeat(43)}`;
    const newKey = new Uint8Array(32).fill(9);
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: KEY });
    mocks.rpc.mockRejectedValueOnce(new RequestError("network")).mockRejectedValueOnce(new RequestError("network"));
    await expect(
      joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Zilda" })
    ).rejects.toMatchObject({ code: "network" });

    roomInviteToken(ROOM_ID, { joinToken: newLink, roomKey: newKey });
    mocks.rpc.mockRejectedValueOnce(new RequestError("invalid_token"));
    await expect(loadRoom(ROOM_ID)).rejects.toMatchObject({ code: "invalid_token" });
    mocks.rpc.mockImplementationOnce(decodeThrough(sealedWire(2)));
    await joinRoom({ roomId: ROOM_ID, joinToken: newLink, displayName: "Zilda" });

    expect(mocks.rpc.mock.lastCall?.[1].p_join_token).toBe(newLink);
    expect(getRoomKeyBytes(ROOM_ID)).toEqual(newKey);
  });

  it("opens the seat with the next link after an answer it could not read", async () => {
    const rightKey = new Uint8Array(32).fill(9);
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: KEY });
    mocks.rpc.mockImplementation(decodeThrough(sealedWire(2)));
    mocks.openSealedRoomView.mockRejectedValueOnce(new RequestError("invalid_wire"));
    await expect(
      joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Zilda" })
    ).rejects.toMatchObject({ code: "invalid_wire" });
    const seat = getRoomMemberToken(ROOM_ID);

    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: rightKey });
    await expect(loadRoom(ROOM_ID)).resolves.toEqual(view(2));

    expect(seat).toMatch(/^armm1_[A-Za-z0-9_-]{43}$/);
    expect(getRoomMemberToken(ROOM_ID)).toBe(seat);
    expect(getRoomKeyBytes(ROOM_ID)).toEqual(rightKey);
  });

  it("never lets a link replace the key of a seat that still works", async () => {
    const stored = { memberToken: `armm1_${"D".repeat(43)}`, roomKey: "A".repeat(43) };
    localStorage.setItem(`dividimos.assignment-room.${ROOM_ID}`, JSON.stringify(stored));
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: new Uint8Array(32).fill(9) });
    mocks.rpc.mockImplementationOnce(decodeThrough(sealedWire(3)));

    await expect(loadRoom(ROOM_ID)).resolves.toEqual(view(3));

    expect(JSON.parse(localStorage.getItem(`dividimos.assignment-room.${ROOM_ID}`) ?? "")).toEqual(stored);
  });

  it("keeps the seat's key through several links opened without signal", async () => {
    const stored = { memberToken: `armm1_${"D".repeat(43)}`, roomKey: "A".repeat(43) };
    localStorage.setItem(`dividimos.assignment-room.${ROOM_ID}`, JSON.stringify(stored));
    mocks.rpc.mockRejectedValue(new RequestError("network"));
    for (const fill of [7, 9]) {
      roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: new Uint8Array(32).fill(fill) });
      await expect(loadRoom(ROOM_ID)).rejects.toMatchObject({ code: "network" });
    }
    expect(getRoomKeyBytes(ROOM_ID)).toEqual(KEY);

    mocks.rpc.mockReset().mockImplementationOnce(decodeThrough(sealedWire(3)));
    await expect(loadRoom(ROOM_ID)).resolves.toEqual(view(3));

    expect(JSON.parse(localStorage.getItem(`dividimos.assignment-room.${ROOM_ID}`) ?? "")).toEqual(stored);
  });

  it("keeps reading the room with the group's key when a member opens a link", async () => {
    const stored = { memberToken: `armm1_${"D".repeat(43)}` };
    localStorage.setItem(`dividimos.assignment-room.${ROOM_ID}`, JSON.stringify(stored));
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: new Uint8Array(32).fill(9) });
    expect(getRoomKeyBytes(ROOM_ID)).toBeNull();
    mocks.rpc.mockImplementationOnce(decodeThrough(sealedWire(3)));

    await expect(loadRoom(ROOM_ID)).resolves.toEqual(view(3));

    expect(mocks.readRoomKey).toHaveBeenCalledWith(ROOM_ID, "participant");
    expect(JSON.parse(localStorage.getItem(`dividimos.assignment-room.${ROOM_ID}`) ?? "")).toEqual(stored);
  });

  it("retains a minted member capability when lost-response recovery is offline", async () => {
    roomInviteToken(ROOM_ID, { joinToken: JOIN_TOKEN, roomKey: KEY });
    mocks.rpc
      .mockRejectedValueOnce(new RequestError("network"))
      .mockRejectedValueOnce(new RequestError("network"));

    await expect(
      joinRoom({ roomId: ROOM_ID, joinToken: JOIN_TOKEN, displayName: "Bia" })
    ).rejects.toMatchObject({ code: "network" });

    expect(getRoomMemberToken(ROOM_ID)).toMatch(
      /^armm1_[A-Za-z0-9_-]{43}$/
    );
  });

  it("sends the split again after a failed one", async () => {
    const other = "00000000-0000-4000-8000-000000000004";
    mocks.rpc
      .mockRejectedValueOnce(new RequestError("network"))
      .mockImplementationOnce(decodeThrough(sealedWire(3)));
    const input = {
      roomId: ROOM_ID,
      itemId: ITEM_ID,
      expectedItemRevision: 2,
      shares: [
        { participantId: PARTICIPANT_ID, ticks: 60_000 },
        { participantId: other, ticks: 60_000 },
      ],
    };

    await expect(setRoomItemClaims(input)).rejects.toMatchObject({ code: "network" });
    await expect(setRoomItemClaims(input)).resolves.toEqual(view(3));

    expect(mocks.rpc).toHaveBeenLastCalledWith(
      "set_assignment_room_item_claims",
      {
        p_room_id: ROOM_ID,
        p_item_id: ITEM_ID,
        p_expected_item_revision: 2,
        p_claims: [
          { participantId: PARTICIPANT_ID, ticks: 60_000 },
          { participantId: other, ticks: 60_000 },
        ],
      },
      expect.any(Function)
    );
  });

  it("sends the member token when a participant shares an item", async () => {
    const memberToken = `armm1_${"K".repeat(43)}`;
    localStorage.setItem(
      `dividimos.assignment-room.${ROOM_ID}`,
      JSON.stringify({ memberToken })
    );
    mocks.rpc.mockImplementationOnce(decodeThrough(sealedWire(2)));

    await setRoomShareMember({
      roomId: ROOM_ID,
      itemId: ITEM_ID,
      participantId: PARTICIPANT_ID,
      member: false,
    });

    expect(mocks.rpc).toHaveBeenCalledWith(
      "set_assignment_room_share_member",
      {
        p_room_id: ROOM_ID,
        p_member_token: memberToken,
        p_item_id: ITEM_ID,
        p_participant_id: PARTICIPANT_ID,
        p_member: false,
      },
      expect.any(Function)
    );
  });

  it("sends a null member token when the host shares an item", async () => {
    mocks.rpc.mockImplementationOnce(decodeThrough(sealedHostWire(2)));

    await setRoomShareMember({
      roomId: ROOM_ID,
      itemId: ITEM_ID,
      participantId: PARTICIPANT_ID,
      member: true,
    });

    expect(mocks.rpc).toHaveBeenCalledWith(
      "set_assignment_room_share_member",
      {
        p_room_id: ROOM_ID,
        p_member_token: null,
        p_item_id: ITEM_ID,
        p_participant_id: PARTICIPANT_ID,
        p_member: true,
      },
      expect.any(Function)
    );
  });

  it("sends the expected revision and split mode for an item", async () => {
    mocks.rpc.mockImplementationOnce(decodeThrough(sealedWire(3)));

    await setRoomItemSplitMode({
      roomId: ROOM_ID,
      itemId: ITEM_ID,
      expectedItemRevision: 2,
      splitMode: "shared",
    });

    expect(mocks.rpc).toHaveBeenCalledWith(
      "set_assignment_room_item_split_mode",
      {
        p_room_id: ROOM_ID,
        p_item_id: ITEM_ID,
        p_expected_item_revision: 2,
        p_split_mode: "shared",
      },
      expect.any(Function)
    );
  });

  it("splits leftovers with each item revision and refreshes once after a conflict", async () => {
    mocks.rpc
      .mockRejectedValueOnce(new RequestError("stale_version"))
      .mockImplementationOnce(decodeThrough(sealedWire(5)));

    await expect(
      splitRoomLeftovers({
        roomId: ROOM_ID,
        items: [{ itemId: ITEM_ID, expectedItemRevision: 1 }],
        participantIds: [PARTICIPANT_ID],
      })
    ).rejects.toMatchObject({ code: "stale_version" });

    expect(mocks.rpc).toHaveBeenNthCalledWith(
      1,
      "split_assignment_room_leftovers",
      {
        p_room_id: ROOM_ID,
        p_items: [{ itemId: ITEM_ID, expectedItemRevision: 1 }],
        p_participant_ids: [PARTICIPANT_ID],
      },
      expect.any(Function)
    );
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      "split_assignment_room_leftovers",
      "get_assignment_room",
    ]);
  });

  it("marks the participant done with the stored member token", async () => {
    const memberToken = `armm1_${"L".repeat(43)}`;
    localStorage.setItem(
      `dividimos.assignment-room.${ROOM_ID}`,
      JSON.stringify({ memberToken })
    );
    mocks.rpc.mockImplementationOnce(decodeThrough(sealedWire(4)));

    await setRoomParticipantDone({ roomId: ROOM_ID, done: true });

    expect(mocks.rpc).toHaveBeenCalledWith(
      "set_assignment_room_participant_done",
      { p_room_id: ROOM_ID, p_member_token: memberToken, p_done: true },
      expect.any(Function)
    );
  });

  it("rejects a done mark without a member token before calling the server", async () => {
    await expect(
      setRoomParticipantDone({ roomId: ROOM_ID, done: true })
    ).rejects.toMatchObject({ code: "invalid_token" });

    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("refreshes once after a conflict and never replays the claim", async () => {
    const memberToken = `armm1_${"C".repeat(43)}`;
    localStorage.setItem(
      `dividimos.assignment-room.${ROOM_ID}`,
      JSON.stringify({ memberToken })
    );
    mocks.rpc
      .mockRejectedValueOnce(new RequestError("stale_version"))
      .mockImplementationOnce(decodeThrough(sealedWire(5)));

    await expect(
      setRoomClaim({
        roomId: ROOM_ID,
        itemId: ITEM_ID,
        participantId: PARTICIPANT_ID,
        expectedItemRevision: 1,
        ticks: 120_000,
      })
    ).rejects.toMatchObject({ code: "stale_version" });

    expect(mocks.rpc).toHaveBeenNthCalledWith(
      1,
      "set_assignment_room_claim",
      {
        p_room_id: ROOM_ID,
        p_member_token: memberToken,
        p_item_id: ITEM_ID,
        p_participant_id: PARTICIPANT_ID,
        p_expected_item_revision: 1,
        p_ticks: 120_000,
      },
      expect.any(Function)
    );

    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      "set_assignment_room_claim",
      "get_assignment_room",
    ]);
    expect(useRoomStore.getState().rooms[ROOM_ID].view?.room.revision).toBe(5);
  });

  it("drops a mutation response after the auth generation changes", async () => {
    const pending = Promise.withResolvers<unknown>();
    mocks.rpc.mockReturnValueOnce(pending.promise);
    const mutation = setRoomClaim({
      roomId: ROOM_ID,
      itemId: ITEM_ID,
      participantId: PARTICIPANT_ID,
      expectedItemRevision: 1,
      ticks: 120_000,
    });
    startNewSession();
    resetRoomRuntime();
    pending.resolve(sealedWire(2));

    await expect(mutation).resolves.toEqual(view(2));
    expect(useRoomStore.getState().rooms[ROOM_ID]?.view).toBeUndefined();
  });

  it("clears room credentials while retaining cancelled state", async () => {
    localStorage.setItem(
      `dividimos.assignment-room.${ROOM_ID}`,
      JSON.stringify({ joinToken: JOIN_TOKEN })
    );
    useRoomStore.getState().install(view(2));
    mocks.rpc.mockImplementation(decodeThrough(sealedWire(3, "cancelled")));

    await cancelRoom({ roomId: ROOM_ID, expectedRevision: 2 });

    expect(localStorage.getItem(`dividimos.assignment-room.${ROOM_ID}`)).toBeNull();
    expect(useRoomStore.getState().rooms[ROOM_ID].view?.room.status).toBe(
      "cancelled"
    );
  });

  it("installs finalization and refreshes the signed-in group exactly once", async () => {
    mocks.rpc.mockImplementation(
      replyBy({
        get_assignment_room: sealedHostWire(5),
        get_room_finalization_participants: [],
        finalize_assignment_room: {
          room: sealedHostWire(6),
          ack: {
            groupId: "group-1",
            expenseId: ROOM_ID,
            versionNo: 1,
            ledgerVersion: 4,
            eventId: 8,
          },
        },
      }),
    );
    const memberToken = `armm1_${"E".repeat(43)}`;
    localStorage.setItem(
      `dividimos.assignment-room.${ROOM_ID}`,
      JSON.stringify({ joinToken: JOIN_TOKEN, memberToken })
    );

    await finalizeRoom({
      roomId: ROOM_ID,
      expectedRevision: 5,
      payload: {
        items: [],
        participants: [],
        shares: [],
        payers: [],
        itemAssignments: null,
        splitMethod: "fixed",
      },
    });

    expect(mocks.readGroup).toHaveBeenCalledOnce();
    expect(mocks.readGroup).toHaveBeenCalledWith("group-1");
    expect(useRoomStore.getState().rooms[ROOM_ID].view?.room.revision).toBe(6);
    expect(getRoomMemberToken(ROOM_ID)).toBe(memberToken);
    expect(
      localStorage.getItem(`dividimos.assignment-room.${ROOM_ID}`)
    ).not.toContain(JOIN_TOKEN);
  });

  it("wraps the keyring only for account participants the target group lacks", async () => {
    const joinerTrusted = { userId: JOINER_ID };
    const ledger = emptyGroupLedgerState("group-1");
    ledger.members.set(HOST_ID, "accepted");
    ledger.members.set(MEMBER_ID, "accepted");
    mocks.loadLedger.mockResolvedValueOnce({
      state: ledger,
      blockedAtSeq: null,
    });
    mocks.planRoomFinalize.mockReturnValueOnce(
      finalizePlan([
        { kind: "user", userId: HOST_ID },
        { kind: "user", userId: MEMBER_ID },
        { kind: "user", userId: JOINER_ID },
        { kind: "guest", guestId: GUEST_ID },
      ]),
    );
    mocks.identitiesFor.mockResolvedValueOnce(
      new Map([[JOINER_ID, joinerTrusted]]),
    );
    const joinerWrap = {
      epoch: 1,
      recipientId: JOINER_ID,
      recipientGeneration: 1,
      sealed: "\\x02",
    };
    mocks.wrapEpochsFor.mockResolvedValueOnce([joinerWrap]);
    mocks.rpc.mockImplementation(
      replyBy({
        get_assignment_room: sealedHostWire(5),
        get_room_finalization_participants: [],
        finalize_assignment_room: {
          room: sealedHostWire(6),
          ack: {
            groupId: "group-1",
            expenseId: ROOM_ID,
            versionNo: 1,
            ledgerVersion: 4,
            eventId: 8,
          },
        },
      }),
    );

    await finalizeRoom({
      roomId: ROOM_ID,
      expectedRevision: 5,
      payload: {
        items: [],
        participants: [
          { kind: "user", userId: HOST_ID },
          { kind: "user", userId: MEMBER_ID },
          { kind: "user", userId: JOINER_ID },
          { kind: "guest", guestId: null, displayName: "Convidada" },
        ],
        shares: [],
        payers: [],
        itemAssignments: null,
        splitMethod: "fixed",
      },
    });

    expect(mocks.identitiesFor).toHaveBeenCalledOnce();
    expect(mocks.identitiesFor).toHaveBeenCalledWith([JOINER_ID]);
    expect(mocks.wrapEpochsFor).toHaveBeenCalledOnce();
    expect(mocks.wrapEpochsFor).toHaveBeenCalledWith({
      groupId: "group-1",
      recipient: joinerTrusted,
      epochs: [1],
    });
    expect(mocks.rpc).toHaveBeenCalledWith(
      "finalize_assignment_room",
      expect.objectContaining({
        p_invitee_wraps: [joinerWrap],
        p_guest_keyring: expect.anything(),
      }),
      expect.any(Function),
    );
  });

  it("persists the replacement host invitation before rotating it", async () => {
    const oldJoinToken = `armj1_${"C".repeat(43)}`;
    localStorage.setItem(
      `dividimos.assignment-room.${ROOM_ID}`,
      JSON.stringify({ joinToken: oldJoinToken }),
    );
    mocks.rpc.mockImplementation(async (_name, args, decode) => {
      expect(args.p_join_token).toBe(localJoinToken(ROOM_ID));
      expect(args.p_join_token).not.toBe(oldJoinToken);
      return decodeWire(decode, sealedWire(2));
    });

    await rotateRoomJoin(ROOM_ID);

    expect(mocks.rpc).toHaveBeenCalledWith(
      "rotate_assignment_room_join",
      expect.objectContaining({ p_room_id: ROOM_ID }),
      expect.any(Function),
    );
    expect(localJoinToken(ROOM_ID)).toMatch(/^armj1_[A-Za-z0-9_-]{43}$/);
  });

  it("forgets the invitation when the room's code was replaced elsewhere twice in a row", async () => {
    const oldJoinToken = `armj1_${"C".repeat(43)}`;
    localStorage.setItem(
      `dividimos.assignment-room.${ROOM_ID}`,
      JSON.stringify({ joinToken: oldJoinToken }),
    );
    const known: unknown[] = [];
    useRoomStore.getState().install(view(5));
    mocks.rpc.mockImplementation(async (name, args, decode) => {
      if (name === "get_assignment_room") return decodeWire(decode, sealedWire(5 + known.length));
      known.push(args.p_known_revision);
      throw new RequestError("stale_version");
    });

    await expect(rotateRoomJoin(ROOM_ID)).rejects.toMatchObject({ code: "stale_version" });

    expect(known).toEqual([5, 6]);
    expect(localJoinToken(ROOM_ID)).toBeNull();
  });

  it("restores the prior invitation when rotation is rejected", async () => {
    const oldJoinToken = `armj1_${"C".repeat(43)}`;
    localStorage.setItem(
      `dividimos.assignment-room.${ROOM_ID}`,
      JSON.stringify({ joinToken: oldJoinToken }),
    );
    mocks.rpc.mockRejectedValueOnce(new RequestError("not_a_member"));

    await expect(rotateRoomJoin(ROOM_ID)).rejects.toMatchObject({ code: "not_a_member" });

    expect(localJoinToken(ROOM_ID)).toBe(oldJoinToken);
  });

  it("refreshes room and group state after claiming a room guest", async () => {
    const memberToken = `armm1_${"G".repeat(43)}`;
    localStorage.setItem(
      `dividimos.assignment-room.${ROOM_ID}`,
      JSON.stringify({ memberToken }),
    );
    const ack = {
      groupId: "00000000-0000-4000-8000-000000000004",
      expenseId: "00000000-0000-4000-8000-000000000005",
      ledgerVersion: 4,
      eventId: 8,
    };
    mocks.rpc.mockImplementation(
      replyBy({
        get_assignment_room_ledger_completion: {
          roomId: ROOM_ID,
          versionNo: 1,
          lifecycle: "active",
          billCt: "\\x01",
          action: { kind: "claim_guest" },
        },
        get_assignment_room: sealedWire(3),
        redeem_assignment_room_ledger_guest: { ack, keyring: null },
      }),
    );

    await expect(claimRoomGuest(ROOM_ID)).resolves.toEqual(ack);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "redeem_assignment_room_ledger_guest",
      { p_room_id: ROOM_ID, p_member_token: memberToken },
      expect.any(Function),
    );
    expect(mocks.readGroup).toHaveBeenCalledWith(ack.groupId);
    expect(mocks.loadGroupKeys).toHaveBeenCalled();
    expect(mocks.notify).toHaveBeenCalledWith(8, { groupId: ack.groupId, kind: "guest_claimed" });
    expect(mocks.unlockedAccount.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.rpc.mock.invocationCallOrder[0],
    );
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      "get_assignment_room_ledger_completion",
      "get_assignment_room",
      "redeem_assignment_room_ledger_guest",
      "get_assignment_room",
    ]);
  });

  it("tombstones an erased participant in the completion bill and keeps every amount", async () => {
    mocks.rpc.mockImplementation(
      replyBy({
        get_assignment_room_ledger_completion: {
          roomId: ROOM_ID,
          versionNo: 1,
          lifecycle: "active",
          billCt: "\\x01",
          action: { kind: "claim_guest" },
        },
        get_assignment_room: sealedWire(3),
      }),
    );
    const baseView = view(3);
    mocks.openSealedRoomView.mockResolvedValueOnce({
      ...baseView,
      room: {
        ...baseView.room,
        participants: [
          {
            id: MEMBER_ID,
            ordinal: 0,
            displayName: "Ana",
            avatarUrl: null,
            isGuest: false,
            removed: false,
            erased: false,
          },
          {
            id: PARTICIPANT_ID,
            ordinal: 1,
            displayName: DELETED_TOMBSTONE_NAME,
            avatarUrl: null,
            isGuest: true,
            removed: true,
            erased: true,
          },
        ],
      },
    });
    mocks.openRoomBill.mockReturnValueOnce({
      bill: {
        totalCents: 10_000,
        participants: [
          { participantIndex: 0, displayName: "Ana", avatarUrl: null, isGuest: false, erased: false },
          { participantIndex: 1, displayName: "Bia", avatarUrl: null, isGuest: true, erased: false },
        ],
        shares: [7_000, 3_000],
      },
      participantIndexes: [
        { roomParticipantId: MEMBER_ID, index: 0 },
        { roomParticipantId: PARTICIPANT_ID, index: 1 },
      ],
    });

    const completion = await loadRoomCompletion(ROOM_ID);

    expect(completion.bill).toEqual({
      totalCents: 10_000,
      participants: [
        { participantIndex: 0, displayName: "Ana", avatarUrl: null, isGuest: false, erased: false },
        {
          participantIndex: 1,
          displayName: DELETED_TOMBSTONE_NAME,
          avatarUrl: null,
          isGuest: true,
          erased: true,
        },
      ],
      shares: [7_000, 3_000],
    });
  });

  it("reuses a stored member token by refreshing instead of re-entering", async () => {
    localStorage.setItem(
      `dividimos.assignment-room.${ROOM_ID}`,
      JSON.stringify({ memberToken: `armm1_${"H".repeat(43)}` }),
    );
    mocks.rpc.mockImplementation(decodeThrough(sealedWire(4)));

    await enterGroupRoom({ groupId: "group-1", roomId: ROOM_ID });

    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      "refresh_assignment_room_member",
    ]);
    expect(mocks.loadGroup).not.toHaveBeenCalled();
  });

  it("falls through to one fresh enter when the stored token was rotated elsewhere", async () => {
    const rotated = `armm1_${"I".repeat(43)}`;
    localStorage.setItem(
      `dividimos.assignment-room.${ROOM_ID}`,
      JSON.stringify({ joinToken: JOIN_TOKEN, memberToken: rotated }),
    );
    mocks.rpc
      .mockRejectedValueOnce(new RequestError("invalid_token"))
      .mockImplementationOnce(decodeThrough(sealedWire(2)));

    signIn();
    await enterGroupRoom({ groupId: "group-1", roomId: ROOM_ID });

    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      "refresh_assignment_room_member",
      "enter_group_assignment_room",
    ]);
    expect(mocks.rpc.mock.calls[1]?.[1]).toEqual({
      p_room_id: ROOM_ID,
      p_member_token: expect.stringMatching(/^armm1_[A-Za-z0-9_-]{43}$/),
      p_participant_id: expect.stringMatching(UUID_RE),
      p_person_ct: expect.any(String),
    });
    expect(getRoomMemberToken(ROOM_ID)).not.toBe(rotated);
    expect(localJoinToken(ROOM_ID)).toBe(JOIN_TOKEN);
  });

  it("refreshes the group when the room state refuses the entry", async () => {
    mocks.rpc.mockRejectedValueOnce(new RequestError("room_closed"));

    signIn();
    await expect(
      enterGroupRoom({ groupId: "group-1", roomId: ROOM_ID })
    ).rejects.toMatchObject({ code: "room_closed" });

    expect(mocks.loadGroup).toHaveBeenCalledOnce();
    expect(mocks.loadGroup).toHaveBeenCalledWith("group-1");
    expect(localStorage.getItem(`dividimos.assignment-room.${ROOM_ID}`)).toBeNull();
  });

  it("refreshes the group when a fresh enter is denied for a removed participant", async () => {
    mocks.rpc.mockRejectedValueOnce(new RequestError("invalid_token"));

    signIn();
    await expect(
      enterGroupRoom({ groupId: "group-1", roomId: ROOM_ID })
    ).rejects.toMatchObject({ code: "invalid_token" });

    expect(mocks.loadGroup).toHaveBeenCalledOnce();
    expect(mocks.loadGroup).toHaveBeenCalledWith("group-1");
    expect(getRoomMemberToken(ROOM_ID)).toBeNull();
    expect(useAppStore.getState().assignmentRoomAccess[ROOM_ID]).toBe("removed");
  });

  it("keeps the stored join token when the room refuses the entry", async () => {
    localStorage.setItem(
      `dividimos.assignment-room.${ROOM_ID}`,
      JSON.stringify({ joinToken: JOIN_TOKEN }),
    );
    mocks.rpc.mockRejectedValueOnce(new RequestError("room_closed"));

    signIn();
    await expect(
      enterGroupRoom({ groupId: "group-1", roomId: ROOM_ID })
    ).rejects.toMatchObject({ code: "room_closed" });

    expect(localJoinToken(ROOM_ID)).toBe(JOIN_TOKEN);
    expect(getRoomMemberToken(ROOM_ID)).toBeNull();
  });

  it("keeps the stored join token when entering succeeds", async () => {
    localStorage.setItem(
      `dividimos.assignment-room.${ROOM_ID}`,
      JSON.stringify({ joinToken: JOIN_TOKEN }),
    );
    mocks.rpc.mockImplementationOnce(decodeThrough(sealedWire(2)));

    signIn();
    await enterGroupRoom({ groupId: "group-1", roomId: ROOM_ID });

    expect(localJoinToken(ROOM_ID)).toBe(JOIN_TOKEN);
    expect(getRoomMemberToken(ROOM_ID)).toMatch(
      /^armm1_[A-Za-z0-9_-]{43}$/
    );
  });

  it("leaves an existing room-store entry untouched when entering succeeds", async () => {
    useRoomStore.getState().install(view(2));
    mocks.rpc.mockImplementationOnce(decodeThrough(sealedWire(4)));

    signIn();
    await enterGroupRoom({ groupId: "group-1", roomId: ROOM_ID });

    expect(
      useRoomStore.getState().rooms[ROOM_ID]?.view?.room.revision
    ).toBe(2);
  });

  it("creates no room-store entry when entering an untracked room", async () => {
    mocks.rpc.mockImplementationOnce(decodeThrough(sealedWire(2, "open", OTHER_ROOM_ID)));

    signIn();
    await enterGroupRoom({ groupId: "group-1", roomId: OTHER_ROOM_ID });

    expect(useRoomStore.getState().rooms[OTHER_ROOM_ID]).toBeUndefined();
  });

  it("leaves an existing room-store entry when the room refuses the entry", async () => {
    useRoomStore.getState().install(view(2));
    mocks.rpc.mockRejectedValueOnce(new RequestError("room_closed"));

    signIn();
    await expect(
      enterGroupRoom({ groupId: "group-1", roomId: ROOM_ID })
    ).rejects.toMatchObject({ code: "room_closed" });

    expect(
      useRoomStore.getState().rooms[ROOM_ID]?.view?.room.revision
    ).toBe(2);
  });

  it("recovers a lost enter response with the persisted member capability", async () => {
    mocks.rpc
      .mockRejectedValueOnce(new RequestError("network"))
      .mockImplementationOnce(decodeThrough(sealedWire(3)));

    signIn();
    await expect(
      enterGroupRoom({ groupId: "group-1", roomId: ROOM_ID })
    ).resolves.toBeUndefined();

    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      "enter_group_assignment_room",
      "refresh_assignment_room_member",
    ]);
    expect(getRoomMemberToken(ROOM_ID)).toMatch(
      /^armm1_[A-Za-z0-9_-]{43}$/
    );
  });

  it("marks the room joined in the cached group list after entering", async () => {
    const listed: OpenRoom = {
      id: ROOM_ID,
      groupId: "group-1",
      status: "open",
      revision: 1,
      title: "Almoço",
      occurredOn: "2026-09-19",
      totalCents: 100,
      host: { id: "user-host", handle: "ana", name: "Ana", avatarUrl: null, isBot: false },
      createdAt: "2026-09-19T12:00:00.000Z",
      itemCount: 2,
      ownedItemCount: 0,
      claimers: [],
      expenseId: null,
      joined: false,
      locked: false,
    };
    useAppStore.setState({ openAssignmentRoomsByGroupId: { "group-1": [listed] } });
    mocks.rpc.mockImplementationOnce(decodeThrough(sealedWire(2)));

    signIn();
    await enterGroupRoom({ groupId: "group-1", roomId: ROOM_ID });

    expect(useAppStore.getState().openAssignmentRoomsByGroupId["group-1"]).toEqual([
      { ...listed, joined: true },
    ]);
  });

  it("announces a created existing-group room without gating the create", async () => {
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValueOnce(ROOM_ID);
    mocks.rpc
      .mockImplementationOnce(decodeThrough(sealedHostWire(2)))
      .mockImplementationOnce(decodeThrough({ eventId: 9 }));

    const created = await createRoom(
      createInput({ kind: "existing", groupId: "group-1" }),
      "receipt-1",
    );

    expect(created).toEqual(hostView(2));
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual([
      "create_assignment_room",
      "announce_assignment_room",
    ]);
    expect(mocks.rpc.mock.calls[1]?.[1]).toEqual({ p_room_id: ROOM_ID });
    await vi.waitFor(() => expect(mocks.notify).toHaveBeenCalledWith(9, { groupId: "group-1", kind: "assignment_room_opened" }));
  });

  it("keeps a create successful when the announcement fails", async () => {
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValueOnce(ROOM_ID);
    mocks.rpc
      .mockImplementationOnce(decodeThrough(sealedHostWire(2)))
      .mockRejectedValueOnce(new RequestError("room_closed"));

    await expect(
      createRoom(createInput({ kind: "existing", groupId: "group-1" }), "receipt-1")
    ).resolves.toEqual(hostView(2));

    await vi.waitFor(() =>
      expect(mocks.rpc).toHaveBeenCalledWith(
        "announce_assignment_room",
        { p_room_id: ROOM_ID },
        expect.any(Function),
      ),
    );
  });

  it("does not announce a room created outside an existing group", async () => {
    vi.spyOn(globalThis.crypto, "randomUUID").mockReturnValueOnce(ROOM_ID);
    mocks.rpc.mockImplementationOnce(decodeThrough(sealedHostWire(2, { kind: "new" })));

    await createRoom(createInput({ kind: "new", name: "Conta" }), "receipt-1");

    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.notify).not.toHaveBeenCalled();
  });
});
