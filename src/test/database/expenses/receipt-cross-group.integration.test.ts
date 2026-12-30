import { describe, expect, it } from "vitest";
import type { AppendNewExpenseInput } from "@/ledger/application/write-inputs";
import { dispatchInOrder, forceLockContentionRace } from "@/test/db-race-barrier";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, expenseFact, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const CHAVE = "35".repeat(22);
const LOCK_RECEIPT_SQL = "select pg_advisory_xact_lock(hashtextextended($1::text || ':' || $2, 0))";

describe.skipIf(!isIntegrationTestReady)("receipt keys across groups", () => {
  async function receiptRows(creatorId: string, digest: string): Promise<Array<{ groupId: string; id: string }>> {
    return withPg(
      async (db) =>
        (
          await db.query<{ groupId: string; id: string }>(
            `SELECT group_id AS "groupId", id FROM public.ledger_expenses
        WHERE creator_id = $1 AND receipt_digest = decode($2, 'hex') AND status = 'active'
        ORDER BY id`,
            [creatorId, digest],
          )
        ).rows,
    );
  }

  function digestHex(args: { p_receipt_digest?: string | null }): string {
    const digest = args.p_receipt_digest;
    if (typeof digest !== "string") throw new Error("Receipt write carries no digest");
    return digest.slice(2);
  }

  function receiptExpense(groupId: string, participantIds: string[]): AppendNewExpenseInput {
    return { ...lunchExpense(groupId, participantIds), receiptAccessKey: CHAVE };
  }

  async function twoGroups() {
    const [alice, bruno] = await createTestUsers(2);
    const groupA = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const groupB = await createKeyedGroup({ owner: alice, accepted: [bruno] });
    const [aliceActor, brunoActor] = await Promise.all([createE2eeActor(alice), createE2eeActor(bruno)]);
    return { alice, bruno, aliceActor, brunoActor, groupA, groupB };
  }

  it("rejects an exact repeat of a receipt key from the same creator in another group", async () => {
    const { alice, bruno, aliceActor, brunoActor, groupA, groupB } = await twoGroups();
    const original = receiptExpense(groupA, [alice.id, bruno.id]);
    const stored = await aliceActor.prepareExpense(original);
    await stored.send();
    const digest = digestHex(stored.args);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);

    const repeat = await aliceActor.prepareExpense(receiptExpense(groupB, [alice.id, bruno.id]));
    expect(digestHex(repeat.args)).toBe(digest);
    await expect(repeat.send()).rejects.toMatchObject({ code: "duplicate_receipt" });

    expect(await receiptRows(alice.id, digest)).toEqual([{ groupId: groupA, id: original.expenseId }]);
    await expectActorsAgree([aliceActor, brunoActor], groupB, []);
    await expectActorsAgree([aliceActor, brunoActor], groupA, [expenseFact(original)]);
  });

  it.each(["A", "B"] as const)(
    "serializes two creates with one receipt key across groups when group %s's create reaches the lock first",
    async (firstGroup) => {
      const databaseUrl = process.env.SUPABASE_DB_URL;
      if (!databaseUrl) throw new Error("SUPABASE_DB_URL is required for contention tests");
      const { alice, bruno, aliceActor, brunoActor, groupA, groupB } = await twoGroups();
      const inA = receiptExpense(groupA, [alice.id, bruno.id]);
      const inB = receiptExpense(groupB, [alice.id, bruno.id]);
      const writeA = await aliceActor.prepareExpense(inA);
      const writeB = await aliceActor.prepareExpense(inB);
      const digest = digestHex(writeA.args);
      expect(digest).toMatch(/^[0-9a-f]{64}$/);
      expect(digestHex(writeB.args)).toBe(digest);
      const ahead = firstGroup === "A" ? writeA : writeB;
      const behind = firstGroup === "A" ? writeB : writeA;
      const kept = firstGroup === "A" ? inA : inB;
      const dropped = firstGroup === "A" ? inB : inA;

      const { result, contention } = await forceLockContentionRace(
        databaseUrl,
        {
          lockSql: LOCK_RECEIPT_SQL,
          lockParams: [alice.id, digest],
          queryContains: ["append_expense_version"],
          expectedRacers: 2,
        },
        () =>
          dispatchInOrder({
            databaseUrl,
            queryContains: "append_",
            first: () => ahead.send(),
            second: () => behind.send(),
          }),
      );

      expect(contention.observed).toBe(true);
      expect(result[0].status).toBe("fulfilled");
      expect(result[1]).toMatchObject({ status: "rejected", reason: { code: "duplicate_receipt" } });
      expect(await receiptRows(alice.id, digest)).toEqual([{ groupId: kept.groupId, id: kept.expenseId }]);
      await expectActorsAgree([aliceActor, brunoActor], dropped.groupId, []);
      await expectActorsAgree([aliceActor, brunoActor], kept.groupId, [expenseFact(kept)]);
    },
  );

  it("accepts the same receipt key from another creator in the other group after a rejected repeat", async () => {
    const { alice, bruno, aliceActor, brunoActor, groupA, groupB } = await twoGroups();
    const aliceIn = receiptExpense(groupA, [alice.id, bruno.id]);
    const aliceWrite = await aliceActor.prepareExpense(aliceIn);
    await aliceWrite.send();
    const aliceDigest = digestHex(aliceWrite.args);
    const aliceRepeat = await aliceActor.prepareExpense(receiptExpense(groupB, [alice.id, bruno.id]));
    await expect(aliceRepeat.send()).rejects.toMatchObject({ code: "duplicate_receipt" });

    const brunoIn = receiptExpense(groupB, [bruno.id]);
    const brunoWrite = await brunoActor.prepareExpense(brunoIn);
    const brunoDigest = digestHex(brunoWrite.args);
    expect(brunoDigest).not.toBe(aliceDigest);
    await brunoWrite.send();

    expect(await receiptRows(alice.id, aliceDigest)).toEqual([{ groupId: groupA, id: aliceIn.expenseId }]);
    expect(await receiptRows(bruno.id, brunoDigest)).toEqual([{ groupId: groupB, id: brunoIn.expenseId }]);
    await expectActorsAgree([aliceActor, brunoActor], groupB, [expenseFact(brunoIn)]);
  });
});
