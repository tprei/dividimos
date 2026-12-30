import { describe, expect, it } from "vitest";
import { dispatchInOrder, forceLockContentionRace } from "@/test/db-race-barrier";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, expenseFact, lunchExpense, payment, paymentFact } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

describe.skipIf(!isIntegrationTestReady)("settlement operation ids between debtor and creditor", () => {
  it("keeps the debtor's settlement when the creditor sends the same operation id to the same group while the first write holds the group lock", async () => {
    const databaseUrl = process.env.SUPABASE_DB_URL;
    if (!databaseUrl) throw new Error("SUPABASE_DB_URL is required for contention tests");
    const [alice, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const [aliceActor, brunoActor] = await Promise.all([createE2eeActor(alice), createE2eeActor(bruno)]);
    const bill = lunchExpense(groupId, [alice.id, bruno.id]);
    await aliceActor.createExpense(bill);
    const pay = payment({ groupId, fromId: bruno.id, toUserId: alice.id, amountCents: 400 });
    const debtorWrite = await brunoActor.prepareSettlement(pay);
    const creditorWrite = await aliceActor.prepareSettlement(pay);

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: "select id from groups where id = $1 for update",
        lockParams: [groupId],
        queryContains: ["append_settlement"],
        expectedRacers: 2,
        expectedLockWaiters: 2,
      },
      () =>
        dispatchInOrder({
          databaseUrl,
          queryContains: "append_settlement",
          first: () => debtorWrite.send(),
          second: () => creditorWrite.send(),
        }),
    );

    expect(contention.observed).toBe(true);
    expect(result[0].status).toBe("fulfilled");
    expect(result[1]).toMatchObject({ status: "rejected", reason: { code: "invalid_argument" } });

    const stored = await withPg((pg) =>
      pg.query<{ authorId: string }>(
        `SELECT author_id AS "authorId" FROM public.ledger_settlements WHERE operation_id = $1`,
        [pay.operationId],
      ),
    );
    expect(stored.rows).toEqual([{ authorId: bruno.id }]);
    await expectActorsAgree([aliceActor, brunoActor], groupId, [expenseFact(bill), paymentFact(pay)]);
  });
});
