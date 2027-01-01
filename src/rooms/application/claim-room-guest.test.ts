import { EMPTY_GROUP_STATE, resetKeysTest, respondWith, useLocalAccount } from "@/test/keys-test-support";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useKeyStore } from "@/keys/application/keys-store";
import { loadEpochKeyBytes } from "@/keys/infrastructure/epoch-key-storage";
import type * as LoadRoom from "@/rooms/application/load-room";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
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
let billsMoved = false;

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
      if (billsMoved) throw new RequestError("stale_version");
      return { ack: ACK, keyring: { groupId: G1, currentEpoch: 1, sealedKeyring: toPgBytea(sealed) } };
    },
  });
}

beforeEach(async () => {
  vi.stubGlobal("window", { localStorage });
  await resetKeysTest();
  redeemed = 0;
  billsMoved = false;
  writeCredentials(ROOM, { memberToken: `armm1_${"D".repeat(43)}`, roomKey: toBase64Url(ROOM_KEY) });
});
afterEach(() => vi.unstubAllGlobals());

it("records nothing while the account opens only on another phone", async () => {
  await answerAs(await makeKeys());

  await expect(claimRoomGuest(ROOM, 41)).rejects.toMatchObject({ code: "account_locked" });

  expect(redeemed).toBe(0);
  expect(useKeyStore.getState().status).toBe("needs_unlock");
});

it("records the claim and keeps the group's key once the account opens here", async () => {
  await answerAs(await useLocalAccount());

  await expect(claimRoomGuest(ROOM, 41)).resolves.toEqual(ACK);

  expect(redeemed).toBe(1);
  expect(await loadEpochKeyBytes({ ownerId: ME, groupId: G1, epoch: 1 })).toEqual(EPOCH_KEY);
});

it("claims only the bills the phone showed, by the number it was shown with them", async () => {
  await answerAs(await useLocalAccount());

  await claimRoomGuest(ROOM, 41);

  expect(rpc).toHaveBeenCalledWith(
    "redeem_assignment_room_ledger_guest",
    { p_room_id: ROOM, p_member_token: `armm1_${"D".repeat(43)}`, p_shown_at_seq: 41 },
    expect.any(Function),
  );
});

it("says the bills changed when one did since the phone showed them", async () => {
  await answerAs(await useLocalAccount());
  billsMoved = true;

  await expect(claimRoomGuest(ROOM, 41)).rejects.toMatchObject({ code: "refund_changed" });

  expect(redeemed).toBe(1);
});
