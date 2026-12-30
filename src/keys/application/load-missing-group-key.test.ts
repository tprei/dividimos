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

type FirstAnswer = "lost" | "without the key" | "complete";

async function serverHoldsTheKeyFor(mine: Generated, firstAnswer: FirstAnswer): Promise<void> {
  const raw = utf8("0123456789abcdef0123456789abcdef");
  const sealed = toPgBytea(
    await hpkeSeal({
      recipientPublicRaw: mine.encryption.publicRaw,
      info: utf8(KEYRING_WRAP_INFO),
      aad: keyringWrapAad(G1, 1, ME, 1),
      plaintext: raw,
    }),
  );
  const proof = await signedProofRow(mine, { groupId: G1, epoch: 1, creatorId: ME, raw });
  let answer = firstAnswer;
  respondWith({
    get_my_keyring_state: () => {
      const current = answer;
      answer = "complete";
      if (current === "lost") throw new RequestError("network");
      return {
        groups: [{ groupId: G1, currentEpoch: 1, rotationRequiredAt: null }],
        wraps: current === "complete" ? [{ groupId: G1, epoch: 1, sealed }] : [],
        pending: [],
        epochs: [proof],
      };
    },
    get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })],
  });
}

beforeEach(resetKeysTest);

it("opens a group key this device does not hold yet, and asks only once", async () => {
  await serverHoldsTheKeyFor(await useLocalAccount(), "complete");
  await expect(currentEpochKey(G1)).rejects.toMatchObject({ code: "group_locked" });

  await loadMissingGroupKey(G1);
  await loadMissingGroupKey(G1);

  await expect(currentEpochKey(G1)).resolves.toMatchObject({ epoch: 1 });
  expect(keyringReads()).toBe(1);
});

it.each(["lost", "without the key"] as const)(
  "fails when the answer is %s, and opens the group on the next try",
  async (firstAnswer) => {
    await serverHoldsTheKeyFor(await useLocalAccount(), firstAnswer);
    await expect(loadMissingGroupKey(G1)).rejects.toMatchObject({ code: "group_locked" });

    await loadMissingGroupKey(G1);

    await expect(currentEpochKey(G1)).resolves.toMatchObject({ epoch: 1 });
  },
);
