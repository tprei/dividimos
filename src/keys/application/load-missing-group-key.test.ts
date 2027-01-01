import { respondWith, resetKeysTest, useLocalAccount } from "@/test/keys-test-support";
import { beforeEach, expect, it, vi } from "vitest";
import { rpc } from "@/shared/backend/rpc";
import { utf8 } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";
import { G1, type Generated, keyRow, ME, signedProofRow, keyringState, wrapRow } from "@/test/keys-test-fixtures";
import { currentEpochKey } from "./load-group-keys";
import { loadMissingGroupKey } from "./load-missing-group-key";

const keyringReads = () => vi.mocked(rpc).mock.calls.filter(([name]) => name === "get_my_keyring_state").length;

type FirstAnswer = "lost" | "without the key" | "complete";

async function serverHoldsTheKeyFor(mine: Generated, firstAnswer: FirstAnswer): Promise<void> {
  const raw = utf8("0123456789abcdef0123456789abcdef");
  const wrap = await wrapRow(mine, { groupId: G1, epoch: 1, raw });
  const proof = await signedProofRow(mine, { groupId: G1, epoch: 1, creatorId: ME, raw });
  let answer = firstAnswer;
  respondWith({
    get_my_keyring_state: () => {
      const current = answer;
      answer = "complete";
      if (current === "lost") throw new RequestError("network");
      return keyringState({
        groupIds: [G1],
        wraps: current === "complete" ? [wrap] : [],
        epochs: [proof],
      });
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
