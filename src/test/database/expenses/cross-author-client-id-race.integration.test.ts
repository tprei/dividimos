import { describe, expect, it } from "vitest";
import { dispatchInOrder, forceLockContentionRace } from "@/test/db-race-barrier";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, expenseFact, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

describe.skipIf(!isIntegrationTestReady)("client ids across authors in one group", () => {
  it("refuses a second author's expense that reuses a client id already taken in the same group, when the first write holds the group lock", async () => {
    const databaseUrl = process.env.SUPABASE_DB_URL;
    if (!databaseUrl) throw new Error("SUPABASE_DB_URL is required for contention tests");
    const [alice, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const [aliceActor, brunoActor] = await Promise.all([createE2eeActor(alice), createE2eeActor(bruno)]);
    const first = lunchExpense(groupId, [alice.id, bruno.id]);
    const reused = { ...lunchExpense(groupId, [bruno.id, alice.id]), clientId: first.clientId };
    const aliceWrite = await aliceActor.prepareExpense(first);
    const brunoWrite = await brunoActor.prepareExpense(reused);

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: "select id from groups where id = $1 for update",
        lockParams: [groupId],
        queryContains: ["append_expense_version"],
        expectedRacers: 2,
        expectedLockWaiters: 2,
      },
      () =>
        dispatchInOrder({
          databaseUrl,
          queryContains: "append_expense_version",
          first: () => aliceWrite.send(),
          second: () => brunoWrite.send(),
        }),
    );

    expect(contention.observed).toBe(true);
    expect(result[0].status).toBe("fulfilled");
    expect(result[1]).toMatchObject({ status: "rejected", reason: { code: "invalid_argument" } });

    const stored = await withPg((pg) =>
      pg.query<{ id: string; creatorId: string }>(
        `SELECT id, creator_id AS "creatorId" FROM public.ledger_expenses WHERE client_id = $1 ORDER BY id`,
        [first.clientId],
      ),
    );
    expect(stored.rows).toEqual([{ id: first.expenseId, creatorId: alice.id }]);
    await expectActorsAgree([aliceActor, brunoActor], groupId, [expenseFact(first)]);
  });
});
