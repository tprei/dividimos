import { describe, expect, it } from "vitest";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { anonymousVisitor, createE2eeActor, createTestUsers } from "@/test/integration-helpers";
import { prepareActorClaim, resolveActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpenseWithGuest } from "@/test/e2ee-actor-fixtures";
import { rpcErrorCode } from "@/test/e2ee-rpc-test-support";

describe.skipIf(!isIntegrationTestReady)("encrypted ledger guest claim keyrings", () => {
  it("store exactly the sealed keyring and preview and refuse a missing or oversized one", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const owner = await createE2eeActor(ana);
    const guestId = crypto.randomUUID();
    await owner.createExpense(lunchExpenseWithGuest({ groupId, payerId: ana.id, guestId }));
    const { args, send } = await prepareActorClaim(owner, {
      groupId,
      guestId,
      versionNo: 1,
      epoch: 1,
      preview: { displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 },
    });
    for (const malformed of [
      { p_sealed_keyring: null },
      { p_sealed_preview: null },
      { p_sealed_keyring: `\\x${"00".repeat(65537)}` },
    ]) {
      // The generated types refuse null for a bytea argument; the server must still refuse it.
      expect(await rpcErrorCode(owner.client, "issue_ledger_guest_claim", { ...args, ...malformed })).toBe(
        "invalid_argument",
      );
    }
    const { token } = await send();
    expect(await resolveActorClaim(anonymousVisitor(), token)).toMatchObject({
      status: "ready",
      currentEpoch: 1,
      sealedKeyring: args.p_sealed_keyring,
      sealedPreview: args.p_sealed_preview,
    });
  });
});
