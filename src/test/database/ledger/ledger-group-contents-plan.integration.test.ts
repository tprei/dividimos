import { describe, expect, it } from "vitest";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const GROUP_PAGE_SIZE = 30;
const GROUP_INDEX = "ledger_expenses_group_contents_idx";

describe.skipIf(!isIntegrationTestReady)("ledger expense group index plan", () => {
  it("serves a group's newest-first page and its keyset continuation from the group index", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const anaActor = await createE2eeActor(ana);
    await anaActor.createExpense(lunchExpense(groupId, [ana.id, bruno.id]));
    await anaActor.createExpense(lunchExpense(groupId, [bruno.id, ana.id]));

    const plans = await withPg(async (db) => {
      const newest = await db.query<{ created_at: string; id: string }>(
        "SELECT created_at::text AS created_at, id FROM public.ledger_expenses WHERE group_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1",
        [groupId],
      );
      const [boundary] = newest.rows;
      if (boundary === undefined) throw new Error("the group wrote no expense");
      const head = `SELECT e.id FROM public.ledger_expenses e WHERE e.group_id = '${groupId}'::uuid ORDER BY e.created_at DESC, e.id DESC LIMIT ${GROUP_PAGE_SIZE}`;
      const keyset = `SELECT e.id FROM public.ledger_expenses e WHERE e.group_id = '${groupId}'::uuid AND (e.created_at, e.id) < ('${boundary.created_at}'::timestamptz, '${boundary.id}'::uuid) ORDER BY e.created_at DESC, e.id DESC LIMIT ${GROUP_PAGE_SIZE}`;
      await db.query("BEGIN");
      try {
        await db.query("SET LOCAL enable_seqscan = off");
        await db.query("SET LOCAL enable_sort = off");
        const headPlan = await db.query<{ "QUERY PLAN": string }>(`EXPLAIN (COSTS OFF) ${head}`);
        const keysetPlan = await db.query<{ "QUERY PLAN": string }>(`EXPLAIN (COSTS OFF) ${keyset}`);
        return {
          head: headPlan.rows.map((row) => row["QUERY PLAN"]).join("\n"),
          keyset: keysetPlan.rows.map((row) => row["QUERY PLAN"]).join("\n"),
        };
      } finally {
        await db.query("ROLLBACK");
      }
    });
    expect(plans.head).toContain(GROUP_INDEX);
    expect(plans.head).not.toContain("Sort");
    expect(plans.keyset).toContain(GROUP_INDEX);
    expect(plans.keyset).not.toContain("Sort");
  }, 60_000);
});
