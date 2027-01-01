import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "@/shared/backend/database";
import { createKeyedGroup, lunchExpense, lunchExpenseWithGuest, payment } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, expectRpcError, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

type Client = SupabaseClient<Database>;

const since = (client: Client, groupId: string, version: number, afterSeq = 0) =>
  client.rpc("get_ledger_since", {
    p_group_id: groupId,
    p_after_seq: afterSeq,
    p_limit: 500,
    p_fact_version: version,
  });

async function portfolio(client: Client, known: { groupId: string; afterSeq: number }[], version: number) {
  const { data, error } = await client.rpc("get_ledger_portfolio_since", {
    p_known: known.map((group) => ({ ...group, digest: null })),
    p_fact_limit: 100,
    p_chat_version: 1,
    p_fact_version: version,
  });
  expect(error).toBeNull();
  return (data as { groups: { groupId: string }[] }).groups;
}

/** Two groups of Ana. In both she has a bill with a guest who already paid her, and a bill without guests. */
async function twoGroups() {
  const [ana, bruno, outsider] = await createTestUsers(3);
  const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
  const groups = await Promise.all(
    [0, 1].map(async () => {
      const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
      const guestId = crypto.randomUUID();
      const withGuest = lunchExpenseWithGuest({ groupId, payerId: ana.id, guestId });
      const plain = lunchExpense(groupId, [ana.id, bruno.id]);
      await anaActor.createExpense(withGuest);
      await anaActor.createExpense(plain);
      await anaActor.recordSettlement(
        payment({ groupId, fromKind: "guest", fromId: guestId, toUserId: ana.id, amountCents: 300 }),
      );
      return { groupId, guestId, withGuest, plain };
    }),
  );
  return { ana: anaActor, bruno: brunoActor, outsider: (await createE2eeActor(outsider)).client, groups };
}

/** As if the guest had come in with another bill first, which makes their bill a second one. */
async function putOnSecondBill({ guestId, plain }: { guestId: string; plain: { expenseId: string } }) {
  const { rowCount } = await withPg((pg) =>
    pg.query("UPDATE public.ledger_guests SET created_in_expense_id = $2 WHERE id = $1", [guestId, plain.expenseId]),
  );
  expect(rowCount).toBe(1);
}

describe.skipIf(!isIntegrationTestReady)("a group with a guest on a second bill", () => {
  it.each([1, 2])("is closed to an app that asks for fact version %i, and no other group is", async (version) => {
    const { ana, bruno, outsider, groups } = await twoGroups();
    const [shared, other] = groups;
    const known = groups.map(({ groupId }) => ({ groupId, afterSeq: 0 }));
    const before = await portfolio(ana.client, known, version);
    expect(before.map(({ groupId }) => groupId).sort()).toEqual(groups.map(({ groupId }) => groupId).sort());
    await putOnSecondBill(shared);

    for (const { client } of [ana, bruno]) {
      expect(await expectRpcError(since(client, shared.groupId, version))).toBe("unsupported_schema");
      expect((await since(client, other.groupId, version)).error).toBeNull();
    }
    expect(await expectRpcError(since(outsider, shared.groupId, version))).toBe("not_a_member");
    expect(await portfolio(ana.client, known, version)).toEqual(
      before.filter(({ groupId }) => groupId === other.groupId),
    );
  });

  it("is closed even to an app that has read it to the end", async () => {
    const { ana, groups } = await twoGroups();
    const [shared, other] = groups;
    const { data } = await since(ana.client, shared.groupId, 2);
    const { ledgerVersion: afterSeq } = data as { ledgerVersion: number };
    await putOnSecondBill(shared);
    const rest = await portfolio(ana.client, [{ groupId: shared.groupId, afterSeq }], 2);
    expect(rest.map(({ groupId }) => groupId)).toEqual([other.groupId]);
    expect(await expectRpcError(since(ana.client, shared.groupId, 2, afterSeq))).toBe("unsupported_schema");
  });

  it("stays closed once the guest is off that bill, because the old version still counts", async () => {
    const { ana, groups } = await twoGroups();
    const [{ groupId, plain }] = groups;
    const guestId = crypto.randomUUID();
    const dinner = lunchExpenseWithGuest({ groupId, payerId: ana.userId, guestId });
    await ana.createExpense(dinner);
    const { header, payload } = lunchExpense(groupId, [ana.userId]);
    await ana.editExpense({ ...dinner, expectedVersionNo: 1, header, payload });
    await putOnSecondBill({ guestId, plain });
    expect(await expectRpcError(since(ana.client, groupId, 2))).toBe("unsupported_schema");
  });

  it("gives fact version 3 what version 2 had, with that guest or without", async () => {
    const { ana, groups } = await twoGroups();
    const [shared] = groups;
    const known = groups.map(({ groupId }) => ({ groupId, afterSeq: 0 }));
    const page = await since(ana.client, shared.groupId, 2);
    const all = await portfolio(ana.client, known, 2);
    expect(page.error).toBeNull();
    expect(await since(ana.client, shared.groupId, 3)).toEqual(page);
    expect(await portfolio(ana.client, known, 3)).toEqual(all);

    await putOnSecondBill(shared);
    expect(await since(ana.client, shared.groupId, 3)).toEqual(page);
    expect(await portfolio(ana.client, known, 3)).toEqual(all);
  });
});
