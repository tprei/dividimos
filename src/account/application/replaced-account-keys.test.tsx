import { authState, resetKeysTest, respondWith, useLocalAccount } from "@/test/keys-test-support";
import "@/account/application/connect-contexts";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { disconnectDevice } from "@/keys/application/connected-devices";
import { useKeyStore } from "@/keys/application/keys-store";
import { currentEpochKey, requestGroupKeys } from "@/keys/application/load-group-keys";
import { restoreAccountBundle, unlockAccountKeys } from "@/keys/application/unlock-account";
import { saveEpochKey } from "@/keys/infrastructure/epoch-key-storage";
import type { DirectoryKeyRow } from "@/keys/infrastructure/key-directory-wire";
import { hpkeSeal } from "@/keys/infrastructure/key-wrapping";
import { accountBundleBytes, KEYRING_WRAP_INFO, keyringWrapAad } from "@/keys/infrastructure/labels";
import { readRoomKey, roomAccount } from "@/rooms/application/read-room-key";
import { sealRoomOwnerKey } from "@/rooms/infrastructure/room-key";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { currentSession, startNewSession } from "@/shared/backend/session";
import { toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import {
  DEVICE_ID,
  G1,
  type Generated,
  keyRow,
  makeKeys,
  ME,
  OTHER,
  signedProofRow,
  VENDOR_SEED,
} from "@/test/keys-test-fixtures";
import { leaveReplacedAccountKeys } from "./replaced-account-keys";

const CHACARA = G1;
const PASTEL_ROOM = "12284241-5612-4284-8241-561228424156";
const FIRST_KEY = new Uint8Array(32).fill(12);
const SECOND_KEY = new Uint8Array(32).fill(28);

let server: {
  directory: DirectoryKeyRow[];
  currentEpoch: number;
  rotationRequiredAt: string | null;
  epochs: Record<string, unknown>[];
  wraps: { groupId: string; epoch: number; sealed: string }[];
};
let friend: Generated;
let oldKeys: Generated;

async function wrapFor(keys: Generated, generation: number, epoch: number, raw: Uint8Array) {
  const sealed = await hpkeSeal({
    recipientPublicRaw: keys.encryption.publicRaw,
    info: utf8(KEYRING_WRAP_INFO),
    aad: keyringWrapAad(CHACARA, epoch, ME, generation),
    plaintext: raw,
  });
  return { groupId: CHACARA, epoch, sealed: toPgBytea(sealed) };
}

async function phoneDisconnectsTheTablet(): Promise<Generated> {
  const newKeys = await makeKeys();
  server.directory = [
    keyRow({ userId: OTHER, generation: 1, keys: friend }),
    keyRow({ userId: ME, generation: 1, keys: oldKeys, superseded: true }),
    keyRow({ userId: ME, generation: 2, keys: newKeys }),
  ];
  server.rotationRequiredAt = "2026-12-27T21:14:00.000Z";
  server.wraps = [await wrapFor(newKeys, 2, 1, FIRST_KEY)];
  return newKeys;
}

async function friendChangesTheGroupKey(newKeys: Generated): Promise<void> {
  server.currentEpoch = 2;
  server.rotationRequiredAt = null;
  server.epochs.push(await signedProofRow(friend, { groupId: CHACARA, epoch: 2, creatorId: OTHER, raw: SECOND_KEY }));
  server.wraps.push(await wrapFor(newKeys, 2, 2, SECOND_KEY));
}

beforeEach(async () => {
  await resetKeysTest();
  useAppStore.getState().reset();
  [friend, oldKeys] = [await makeKeys(), await useLocalAccount()];
  useKeyStore.getState().setUserId(ME);
  useKeyStore.getState().setStatus("ready");
  await saveEpochKey({ ownerId: ME, groupId: CHACARA, epoch: 1, raw: FIRST_KEY });
  server = {
    directory: [
      keyRow({ userId: OTHER, generation: 1, keys: friend }),
      keyRow({ userId: ME, generation: 1, keys: oldKeys }),
    ],
    currentEpoch: 1,
    rotationRequiredAt: null,
    epochs: [await signedProofRow(friend, { groupId: CHACARA, epoch: 1, creatorId: OTHER, raw: FIRST_KEY })],
    wraps: [await wrapFor(oldKeys, 1, 1, FIRST_KEY)],
  };
  const { userId, selfDataKey } = roomAccount();
  const ownerCt = await sealRoomOwnerKey({
    roomId: PASTEL_ROOM,
    hostUserId: userId,
    roomKey: new Uint8Array(32).fill(56),
    ownerKey: selfDataKey,
  });
  const iracema = { id: ME, handle: "iracema", name: "Iracema Duarte", avatarUrl: null, isBot: false };
  respondWith({
    get_account_keys: () => server.directory,
    get_my_keyring_state: () => ({
      groups: [
        {
          groupId: CHACARA,
          currentEpoch: server.currentEpoch,
          rotationRequiredAt: server.rotationRequiredAt,
        },
      ],
      wraps: server.wraps,
      pending: [],
      epochs: server.epochs,
    }),
    get_group_keyring_state: () => ({
      currentEpoch: server.currentEpoch,
      rotationRequiredAt: server.rotationRequiredAt,
      members: [],
      pending: [],
      myWraps: [],
      epochs: server.epochs,
    }),
    list_hosted_assignment_rooms: () => ({
      rooms: [
        {
          id: PASTEL_ROOM,
          groupId: CHACARA,
          status: "open",
          revision: 1,
          host: iracema,
          headerCt: toPgBytea(new Uint8Array(40)),
          summaryCt: toPgBytea(new Uint8Array(40)),
          itemCount: 3,
          ownedItemCount: 1,
          claimers: [],
          createdAt: "2026-12-27T20:41:00.000Z",
          expenseId: null,
        },
      ],
    }),
    get_assignment_room_key: () => ({ kind: "owner", ct: toPgBytea(ownerCt) }),
  });
  await requestGroupKeys();
  expect((await currentEpochKey(CHACARA)).epoch).toBe(1);
});

afterEach(() => {
  vi.restoreAllMocks();
  useAppStore.getState().reset();
  authState.sessionUserId = null;
});

it("lets the third phone ask for the new keys, and then opens its group and the room it hosts", async () => {
  const newKeys = await phoneDisconnectsTheTablet();
  await friendChangesTheGroupKey(newKeys);

  await requestGroupKeys();
  await vi.waitFor(() => expect(useKeyStore.getState().status).toBe("needs_unlock"));

  useKeyStore.getState().reset();
  startNewSession();
  await unlockAccountKeys(ME);
  expect(useKeyStore.getState().status).toBe("needs_unlock");

  await restoreAccountBundle({
    userId: ME,
    bundle: accountBundleBytes(ME, 2, newKeys.identity.privatePkcs8, newKeys.encryption.privatePkcs8, VENDOR_SEED),
    session: currentSession(),
  });

  expect(useKeyStore.getState()).toMatchObject({ status: "ready", lockedGroupIds: [] });
  expect((await currentEpochKey(CHACARA)).epoch).toBe(2);
  expect(await readRoomKey(PASTEL_ROOM, "host")).toEqual(new Uint8Array(32).fill(56));
  await vi.waitFor(() =>
    expect(rpcVoid).toHaveBeenCalledWith(
      "put_assignment_room_owner_key",
      expect.objectContaining({ p_room_id: PASTEL_ROOM, p_account_generation: 2 }),
    ),
  );
});

it("asks for the new keys as soon as the disconnect is announced, before anyone changes the group key", async () => {
  await phoneDisconnectsTheTablet();

  await requestGroupKeys();

  await vi.waitFor(() => expect(useKeyStore.getState().status).toBe("needs_unlock"));
  expect(useKeyStore.getState().account).toBeNull();
});

it("never locks the phone that is disconnecting another one, even when the announcement comes before the answer", async () => {
  const statuses: string[] = [];
  const stop = useKeyStore.subscribe(({ status }) => statuses.push(status));
  vi.mocked(rpcVoid).mockImplementation(async (name, args) => {
    if (name !== "revoke_device" || args === undefined || !("p_expected_generation" in args)) return;
    server.directory = [
      keyRow({ userId: OTHER, generation: 1, keys: friend }),
      keyRow({ userId: ME, generation: 1, keys: oldKeys, superseded: true }),
      {
        ...keyRow({ userId: ME, generation: 2, keys: oldKeys }),
        identityPublicKey: String(args.p_identity_public_key),
        encryptionPublicKey: String(args.p_encryption_public_key),
      },
    ];
    server.rotationRequiredAt = "2026-12-27T21:14:00.000Z";
    await requestGroupKeys();
    await leaveReplacedAccountKeys();
  });

  await disconnectDevice(DEVICE_ID);
  stop();

  expect(statuses).not.toContain("needs_unlock");
  expect(useKeyStore.getState()).toMatchObject({ status: "ready", account: { generation: 2 } });
});

it("keeps a phone that only waits for a friend to release the group key", async () => {
  server.currentEpoch = 2;
  server.epochs.push(await signedProofRow(friend, { groupId: CHACARA, epoch: 2, creatorId: OTHER, raw: SECOND_KEY }));

  await requestGroupKeys();
  await leaveReplacedAccountKeys();

  expect(useKeyStore.getState()).toMatchObject({
    status: "ready",
    account: { generation: 1 },
    lockedGroupIds: [CHACARA],
  });
});

it("asks for the new keys once the group key changes when the first read of its own keys was lost", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const newKeys = await phoneDisconnectsTheTablet();
  const answer = vi.mocked(rpc).getMockImplementation()!;
  let lost = true;
  vi.mocked(rpc).mockImplementation(async (name, args, decode) => {
    if (lost && JSON.stringify(args) === JSON.stringify({ p_user_ids: [ME] })) throw new RequestError("network");
    return answer(name, args, decode);
  });

  await requestGroupKeys();
  await expect(leaveReplacedAccountKeys()).rejects.toMatchObject({ code: "network" });
  expect(useKeyStore.getState()).toMatchObject({ status: "ready", account: { generation: 1 } });

  lost = false;
  await friendChangesTheGroupKey(newKeys);
  await requestGroupKeys();
  await vi.waitFor(() => expect(useKeyStore.getState().status).toBe("needs_unlock"));
});
