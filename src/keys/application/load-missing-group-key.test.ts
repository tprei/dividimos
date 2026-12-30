import { respondWith, resetKeysTest, useLocalAccount } from "@/test/keys-test-support";
import { beforeEach, expect, it, vi } from "vitest";
import { KEYRING_WRAP_INFO, keyringWrapAad } from "@/keys/infrastructure/labels";
import { hpkeSeal } from "@/keys/infrastructure/key-wrapping";
import { rpc } from "@/shared/backend/rpc";
import { toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";
import { G1, type Generated, keyRow, ME, signedProofRow } from "@/test/keys-test-fixtures";
import { currentEpochKey } from "./load-group-keys";
import { loadMissingGroupKey } from "./load-missing-group-key";

const keyringReads = () => vi.mocked(rpc).mock.calls.filter(([name]) => name === "get_my_keyring_state").length;

async function serverHoldsTheKeyFor(mine: Generated): Promise<{ failNextRead: () => void }> {
  const raw = utf8("0123456789abcdef0123456789abcdef");
  const sealed = toPgBytea(await hpkeSeal({
    recipientPublicRaw: mine.encryption.publicRaw,
    info: utf8(KEYRING_WRAP_INFO),
    aad: keyringWrapAad(G1, 1, ME, 1),
    plaintext: raw,
  }));
  const proof = await signedProofRow(mine, { groupId: G1, epoch: 1, creatorId: ME, raw });
  let failing = false;
  respondWith({
    get_my_keyring_state: () => {
      if (failing) {
        failing = false;
        throw new RequestError("network");
      }
      return {
        groups: [{ groupId: G1, currentEpoch: 1, rotationRequiredAt: null }],
        wraps: [{ groupId: G1, epoch: 1, sealed }],
        pending: [],
        epochs: [proof],
      };
    },
    get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
  });
  return { failNextRead: () => { failing = true; } };
}

beforeEach(resetKeysTest);

it("opens a group key this device does not hold yet, and asks only once", async () => {
  await serverHoldsTheKeyFor(await useLocalAccount());
  await expect(currentEpochKey(G1)).rejects.toMatchObject({ code: "group_locked" });

  await loadMissingGroupKey(G1);
  await loadMissingGroupKey(G1);

  await expect(currentEpochKey(G1)).resolves.toMatchObject({ epoch: 1 });
  expect(keyringReads()).toBe(1);
});

it("fails when the keys could not be read, and opens the group on the next try", async () => {
  const server = await serverHoldsTheKeyFor(await useLocalAccount());
  server.failNextRead();
  await expect(loadMissingGroupKey(G1)).rejects.toMatchObject({ code: "group_locked" });

  await loadMissingGroupKey(G1);

  await expect(currentEpochKey(G1)).resolves.toMatchObject({ epoch: 1 });
});
