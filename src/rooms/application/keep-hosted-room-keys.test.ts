import { authState, respondWith, resetKeysTest, useLocalAccount } from "@/test/keys-test-support";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useKeyStore } from "@/keys/application/keys-store";
import { validateAccountBundle } from "@/keys/infrastructure/key-storage";
import { accountBundleBytes } from "@/keys/infrastructure/labels";
import { loadLedger } from "@/ledger/application/load-ledger";
import { emptyGroupLedgerState, type ExpenseFoldEntry } from "@/ledger/domain/fold";
import { lockedRoomSummary, openListedRoomSummary } from "@/rooms/application/open-room-summary";
import { readRoomKey, roomAccount } from "@/rooms/application/read-room-key";
import type { SealedRoomSummary } from "@/rooms/domain/room";
import {
  clearAllRoomCredentials,
  forgetRoomJoinToken,
  getHostRoomKey,
  keepHostRoomKey,
  roomInviteToken,
  writeCredentials,
} from "@/rooms/infrastructure/room-credentials";
import { sealRoomOwnerKey } from "@/rooms/infrastructure/room-key";
import { rpc } from "@/shared/backend/rpc";
import { startNewSession } from "@/shared/backend/session";
import { toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { G1, G2, makeKeys, ME, OTHER, VENDOR_SEED } from "@/test/keys-test-fixtures";
import { member, snapshot } from "@/test/store-fixtures";
import { keepHostedRoomKeys } from "./keep-hosted-room-keys";

vi.mock("@/ledger/application/load-ledger", () => ({ loadLedger: vi.fn() }));

const OPEN_ROOM = "77777777-7777-4777-8777-777777777777";
const RECORDED_ROOM = "88888888-8888-4888-8888-888888888888";
const FRIENDS_ROOM = "99999999-9999-4999-8999-999999999999";
const JOIN_TOKEN = `armj1_${"A".repeat(43)}`;
const OPEN_KEY = new Uint8Array(32).fill(3);
const RECORDED_KEY = new Uint8Array(32).fill(4);

const SUMMARY: SealedRoomSummary = {
  id: OPEN_ROOM, groupId: G1, status: "open", revision: 1, headerCt: new Uint8Array(40), summaryCt: new Uint8Array(40),
  itemCount: 2, ownedItemCount: 1, claimers: [],
  host: { id: ME, handle: "dora", name: "Dora", avatarUrl: null, isBot: false },
  createdAt: "2026-12-25T00:00:00.000Z", expenseId: null,
};

function hostedList() {
  return { rooms: [{ ...SUMMARY, headerCt: toPgBytea(SUMMARY.headerCt), summaryCt: toPgBytea(SUMMARY.summaryCt) }] };
}

function roomExpense(creatorId: string, roomId: string | null): ExpenseFoldEntry {
  return {
    creatorId, createdAt: "2026-12-24T00:00:00.000Z", v1AssignmentRoomId: roomId, lastVersionNo: 1, versions: [],
    current: null, invalidLatest: false, unsupported: false,
  };
}

function askedRoomId(): string {
  const args = vi.mocked(rpc).mock.lastCall?.[1];
  if (args === undefined || !("p_room_id" in args)) throw new Error("no room was asked for");
  return String(args.p_room_id);
}

async function sealedRoomKeys(): Promise<Record<string, string>> {
  const { userId, selfDataKey } = roomAccount();
  const seal = async (roomId: string, roomKey: Uint8Array) =>
    toPgBytea(await sealRoomOwnerKey({ roomId, hostUserId: userId, roomKey, ownerKey: selfDataKey }));
  return { [OPEN_ROOM]: await seal(OPEN_ROOM, OPEN_KEY), [RECORDED_ROOM]: await seal(RECORDED_ROOM, RECORDED_KEY) };
}

async function replaceAccountKeys(): Promise<void> {
  const keys = await makeKeys();
  useKeyStore.getState().setAccount(await validateAccountBundle(
    accountBundleBytes(ME, 2, keys.identity.privatePkcs8, keys.encryption.privatePkcs8, VENDOR_SEED),
  ));
}

beforeEach(async () => {
  vi.stubGlobal("window", { localStorage });
  localStorage.clear();
  await resetKeysTest();
  await useLocalAccount();
  const sealed = await sealedRoomKeys();
  respondWith({
    list_hosted_assignment_rooms: hostedList,
    get_assignment_room_key: () => ({ kind: "owner", ct: sealed[askedRoomId()] }),
  });
  useAppStore.setState({
    groups: {
      [G1]: snapshot(G1, { members: [member(ME, "accepted")] }),
      [G2]: snapshot(G2, { members: [member(ME, "invited")] }),
    },
  });
  vi.mocked(loadLedger).mockImplementation(async (groupId) => ({
    foldVersion: 1, groupId, lastSeq: 2, blockedAtSeq: null,
    state: {
      ...emptyGroupLedgerState(groupId),
      expenses: new Map([
        [RECORDED_ROOM, roomExpense(ME, RECORDED_ROOM)],
        [FRIENDS_ROOM, roomExpense(OTHER, FRIENDS_ROOM)],
        ["plain", roomExpense(ME, null)],
      ]),
    },
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  useAppStore.getState().reset();
  authState.sessionUserId = null;
});

it("still opens an open room and a recorded one after the account keys were replaced", async () => {
  await keepHostedRoomKeys();
  await replaceAccountKeys();

  expect(await readRoomKey(OPEN_ROOM, "host")).toEqual(new Uint8Array(32).fill(3));
  expect(await readRoomKey(RECORDED_ROOM, "host")).toEqual(new Uint8Array(32).fill(4));
});

it("asks only for the rooms this person hosts, in the groups they are in", async () => {
  await keepHostedRoomKeys();

  const asked = vi.mocked(rpc).mock.calls.flatMap(([name, args]) =>
    name === "get_assignment_room_key" && args !== undefined && "p_room_id" in args ? [args.p_room_id] : []);
  expect(asked.sort()).toEqual([OPEN_ROOM, RECORDED_ROOM]);
  expect(vi.mocked(loadLedger).mock.calls).toEqual([[G1]]);
});

it("keeps an open room the server's list of the newest ones leaves out", async () => {
  const sealed = await sealedRoomKeys();
  respondWith({
    list_hosted_assignment_rooms: () => ({ rooms: [] }),
    get_assignment_room_key: () => ({ kind: "owner", ct: sealed[askedRoomId()] }),
  });
  useAppStore.setState({ assignmentRoomSummaries: { [OPEN_ROOM]: lockedRoomSummary(SUMMARY) } });

  await keepHostedRoomKeys();
  await replaceAccountKeys();

  expect(await readRoomKey(OPEN_ROOM, "host")).toEqual(new Uint8Array(32).fill(3));
});

it("keeps nothing that arrives after the account left this phone", async () => {
  const sealed = await sealedRoomKeys();
  const answer = Promise.withResolvers<void>();
  respondWith({
    list_hosted_assignment_rooms: hostedList,
    get_assignment_room_key: async () => {
      const ct = sealed[askedRoomId()];
      await answer.promise;
      return { kind: "owner", ct };
    },
  });

  const keeping = keepHostedRoomKeys();
  await vi.waitFor(() => expect(askedRoomId()).toBeTruthy());
  startNewSession();
  answer.resolve();
  await keeping;

  expect(localStorage).toHaveLength(0);
});

it("keeps the recorded room when the list of open ones cannot be read", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const sealed = await sealedRoomKeys();
  respondWith({
    list_hosted_assignment_rooms: () => { throw new RequestError("network"); },
    get_assignment_room_key: () => ({ kind: "owner", ct: sealed[askedRoomId()] }),
  });

  await expect(keepHostedRoomKeys()).resolves.toBeUndefined();
  await replaceAccountKeys();

  expect(await readRoomKey(RECORDED_ROOM, "host")).toEqual(new Uint8Array(32).fill(4));
});

it("still counts a read that ends after the account keys were replaced", async () => {
  const sealed = await sealedRoomKeys();
  const answer = Promise.withResolvers<void>();
  respondWith({
    list_hosted_assignment_rooms: hostedList,
    get_assignment_room_key: async () => {
      const ct = sealed[askedRoomId()];
      await answer.promise;
      return { kind: "owner", ct };
    },
  });

  const keeping = keepHostedRoomKeys();
  await replaceAccountKeys();
  answer.resolve();
  await keeping;

  expect(await readRoomKey(OPEN_ROOM, "host")).toEqual(new Uint8Array(32).fill(3));
});

it("keeps the key of a room recorded on this phone, whose server copy no longer opens", async () => {
  writeCredentials(OPEN_ROOM, { joinToken: JOIN_TOKEN, roomKey: toBase64Url(OPEN_KEY) });
  await replaceAccountKeys();
  expect(await readRoomKey(OPEN_ROOM, "host")).toEqual(new Uint8Array(32).fill(3));

  forgetRoomJoinToken(OPEN_ROOM);

  expect(await readRoomKey(OPEN_ROOM, "host")).toEqual(new Uint8Array(32).fill(3));
});

it("never takes the host's key from an invite link", async () => {
  keepHostRoomKey(OPEN_ROOM, OPEN_KEY);

  roomInviteToken(OPEN_ROOM, { joinToken: JOIN_TOKEN, roomKey: new Uint8Array(32).fill(9) });
  forgetRoomJoinToken(OPEN_ROOM);

  expect(await readRoomKey(OPEN_ROOM, "host")).toEqual(new Uint8Array(32).fill(3));
});

it("does not trust a key that came in a link, even after this phone made a new link", () => {
  const linkKey = "J".repeat(42) + "I";
  writeCredentials(OPEN_ROOM, { inviteToken: JOIN_TOKEN, roomKey: linkKey });
  expect(getHostRoomKey(OPEN_ROOM)).toBeNull();

  writeCredentials(OPEN_ROOM, { inviteToken: JOIN_TOKEN, joinToken: `armj1_${"B".repeat(43)}`, roomKey: linkKey });
  expect(getHostRoomKey(OPEN_ROOM)).toBeNull();
});

it("leaves no room key behind when the account signs out", async () => {
  keepHostRoomKey(OPEN_ROOM, OPEN_KEY);

  clearAllRoomCredentials();

  expect(localStorage).toHaveLength(0);
});

it("lists a room this phone cannot open as protected instead of failing the whole list", async () => {
  await replaceAccountKeys();

  expect(await openListedRoomSummary(SUMMARY)).toMatchObject({ id: OPEN_ROOM, locked: true, itemCount: 2 });
  await expect(readRoomKey(OPEN_ROOM, "host")).rejects.toMatchObject({ code: "room_key_replaced" });
});
