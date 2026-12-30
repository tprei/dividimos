import { EMPTY_GROUP_STATE, resetKeysTest, respondWith, useLocalAccount } from "@/test/keys-test-support";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useKeyStore } from "@/keys/application/keys-store";
import { loadEpochKeyBytes } from "@/keys/infrastructure/epoch-key-storage";
import type * as LoadRoom from "@/rooms/application/load-room";
import { writeCredentials } from "@/rooms/infrastructure/room-credentials";
import { sealRoomGuestKeyring } from "@/rooms/infrastructure/room-key";
import { toBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { G1, type Generated, keyRow, makeKeys, ME, OTHER, signedProofRow } from "@/test/keys-test-fixtures";
import { claimRoomGuest } from "./claim-room-guest";

vi.mock("@/groups/application/read-group", () => ({ readGroup: vi.fn(async () => undefined) }));
vi.mock("@/notifications/application/announce-event", () => ({ notify: vi.fn() }));
vi.mock("@/rooms/application/load-room-completion", () => ({ loadRoomCompletion: vi.fn(async () => undefined) }));
vi.mock("@/rooms/application/load-room", async (importOriginal) => ({
  ...(await importOriginal<typeof LoadRoom>()),
  loadRoom: vi.fn(async () => undefined),
}));

const ROOM = "77777777-7777-4777-8777-777777777777";
const ACK = { groupId: G1, expenseId: ROOM, ledgerVersion: 4, eventId: 9 };
const ROOM_KEY = new Uint8Array(32).fill(3);
const EPOCH_KEY = new Uint8Array(32).fill(5);

let redeemed = 0;

async function answerAs(mine: Generated): Promise<void> {
  const host = await makeKeys();
  const sealed = await sealRoomGuestKeyring({
    roomId: ROOM,
    groupId: G1,
    roomKey: ROOM_KEY,
    epochs: [{ epoch: 1, key: EPOCH_KEY }],
  });
  const proof = await signedProofRow(host, { groupId: G1, epoch: 1, creatorId: OTHER, raw: EPOCH_KEY });
  respondWith({
    get_account_keys: () => [
      keyRow({ userId: ME, generation: 1, keys: mine }),
      keyRow({ userId: OTHER, generation: 1, keys: host }),
    ],
    get_group_keyring_state: () => ({ ...EMPTY_GROUP_STATE, epochs: [proof] }),
    get_my_keyring_state: () => ({ groups: [], wraps: [], pending: [], epochs: [] }),
    redeem_assignment_room_ledger_guest: () => {
      redeemed += 1;
      return { ack: ACK, keyring: { groupId: G1, currentEpoch: 1, sealedKeyring: toPgBytea(sealed) } };
    },
  });
}

beforeEach(async () => {
  vi.stubGlobal("window", { localStorage });
  await resetKeysTest();
  redeemed = 0;
  writeCredentials(ROOM, { memberToken: `armm1_${"D".repeat(43)}`, roomKey: toBase64Url(ROOM_KEY) });
});
afterEach(() => vi.unstubAllGlobals());

it("records nothing while the account opens only on another phone", async () => {
  await answerAs(await makeKeys());

  await expect(claimRoomGuest(ROOM)).rejects.toMatchObject({ code: "account_locked" });

  expect(redeemed).toBe(0);
  expect(useKeyStore.getState().status).toBe("needs_unlock");
});

it("records the claim and keeps the group's key once the account opens here", async () => {
  await answerAs(await useLocalAccount());

  await expect(claimRoomGuest(ROOM)).resolves.toEqual(ACK);

  expect(redeemed).toBe(1);
  expect(await loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 })).toEqual(EPOCH_KEY);
});
