import { respondWith, resetKeysTest, useLocalAccount } from "@/test/keys-test-support";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { saveEpochKey } from "@/keys/infrastructure/epoch-key-storage";
import { useKeyStore } from "@/keys/application/keys-store";
import { sealRoomGroupKey } from "@/rooms/infrastructure/room-key";
import { startNewSession } from "@/shared/backend/session";
import { toPgBytea } from "@/shared/kernel/bytes";
import { G1, keyRow, ME, signedProofRow } from "@/test/keys-test-fixtures";
import { readRoomKey } from "./read-room-key";

const ROOM = "77777777-7777-4777-8777-777777777777";

beforeEach(async () => {
  vi.stubGlobal("window", { localStorage });
  await resetKeysTest();
});
afterEach(() => vi.unstubAllGlobals());

it("opens a group room for a member whose page was just reloaded", async () => {
  const mine = await useLocalAccount();
  const roomKey = new Uint8Array(32).fill(3);
  const epochRaw = new Uint8Array(32).fill(5);
  await saveEpochKey({ ownerId: ME, groupId: G1, epoch: 2, raw: epochRaw });
  const ct = await sealRoomGroupKey({
    roomId: ROOM,
    groupId: G1,
    epoch: 2,
    roomKey,
    epochKey: await importAeadKey(epochRaw),
  });
  const proof = await signedProofRow(mine, { groupId: G1, epoch: 2, creatorId: ME, raw: epochRaw });
  respondWith({
    get_assignment_room_key: () => ({ kind: "group", groupId: G1, epoch: 2, ct: toPgBytea(ct) }),
    get_group_keyring_state: () => ({
      currentEpoch: 2,
      rotationRequiredAt: null,
      members: [],
      pending: [],
      myWraps: [],
      epochs: [proof],
    }),
    get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
  });
  useKeyStore.getState().reset();
  startNewSession();

  expect(await readRoomKey(ROOM, "participant")).toEqual(new Uint8Array(32).fill(3));
});
