import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { acceptInvitation, createE2eeActor, createTestUsers, dmArgs, rpcDecoded } from "@/test/integration-helpers";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { loadSharedSpending } from "@/groups/application/load-shared-spending";
import { useAppStore } from "@/store/app-store";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, expenseFact, payment, paymentFact, splitExpense } from "@/test/e2ee-actor-fixtures";
import { enterBrowserAs } from "@/test/e2ee-browser";
import type { Database } from "@/shared/backend/database";
import { startNewSession } from "@/shared/backend/session";

type BrowserRpc = SupabaseClient<Database>["rpc"];
const browser = vi.hoisted((): { client: SupabaseClient<Database> | null } => ({ client: null }));

vi.mock("@supabase/ssr", () => ({
  createBrowserClient: () => ({
    rpc: (...args: Parameters<BrowserRpc>) => {
      if (browser.client === null) throw new Error("the browser has no session");
      return browser.client.rpc(...args);
    },
    // Signed-in viewers are set on the store; only an anonymous read reaches the session lookup.
    auth: { getSession: async () => ({ data: { session: null } }) },
  }),
}));

interface SharedSpending {
  expenseCount: number;
  totalCents: number;
  myShareCents: number;
  theirShareCents: number;
  lastBills: { id: string; createdAt: string }[];
}

const NOTHING_SHARED: SharedSpending = {
  expenseCount: 0,
  totalCents: 0,
  myShareCents: 0,
  theirShareCents: 0,
  lastBills: [],
};

const newestFirst = (...bills: { expenseId: string }[]) =>
  bills.map((bill) => ({ id: bill.expenseId, createdAt: expect.any(String) }));

async function sharedSpendingSeenBy(viewer: E2eeActor, otherUserId: string): Promise<SharedSpending | undefined> {
  startNewSession();
  browser.client = viewer.client;
  await enterBrowserAs(viewer);
  await loadSharedSpending(otherUserId);
  return useAppStore.getState().sharedSpending[otherUserId];
}

describe.skipIf(!isIntegrationTestReady)("encrypted shared spending", () => {
  it("sums only active bills both users share across accepted groups and DMs, per viewer", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const [anaActor, brunoActor, carlaActor] = await Promise.all(
      [ana, bruno, carla].map((user) => createE2eeActor(user)),
    );
    const dm = await rpcDecoded(anaActor.client, "get_or_create_dm", await dmArgs(ana, bruno.id), decodeMutationAck);
    await acceptInvitation(bruno, dm.groupId);
    const shared = splitExpense(groupId, [ana.id, bruno.id], [1500, 1500]);
    const withCarla = splitExpense(groupId, [ana.id, carla.id], [1200, 1200]);
    const removed = splitExpense(groupId, [bruno.id, ana.id], [501, 500]);
    const direct = splitExpense(dm.groupId, [ana.id, bruno.id], [1001, 1000]);
    for (const bill of [shared, withCarla, direct]) await anaActor.createExpense(bill);
    await brunoActor.createExpense(removed);
    const deletion = await brunoActor.deleteExpense(removed);
    await expectActorsAgree([anaActor, brunoActor, carlaActor], groupId, [
      expenseFact(shared),
      expenseFact(withCarla),
      expenseFact(removed, { versionNo: deletion.versionNo, status: "deleted" }),
    ]);
    await expectActorsAgree([anaActor, brunoActor], dm.groupId, [expenseFact(direct)]);

    expect(await sharedSpendingSeenBy(anaActor, bruno.id)).toEqual({
      expenseCount: 2,
      totalCents: 5001,
      myShareCents: 2501,
      theirShareCents: 2500,
      lastBills: newestFirst(direct, shared),
    });
    expect(await sharedSpendingSeenBy(brunoActor, ana.id)).toEqual({
      expenseCount: 2,
      totalCents: 5001,
      myShareCents: 2500,
      theirShareCents: 2501,
      lastBills: newestFirst(direct, shared),
    });
    expect(await sharedSpendingSeenBy(anaActor, crypto.randomUUID())).toEqual(NOTHING_SHARED);
    await expect(sharedSpendingSeenBy(anaActor, ana.id)).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("leaves out groups where the viewer is an outsider, a pending invitee or a former member", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const outside = await createKeyedGroup({ owner: bruno, accepted: [carla] });
    const pending = await createKeyedGroup({ owner: bruno, accepted: [], invited: [ana] });
    const left = await createKeyedGroup({ owner: bruno, accepted: [ana] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const settled = splitExpense(left, [bruno.id, ana.id], [1500, 1500]);
    const bills = [
      splitExpense(outside, [bruno.id, carla.id], [500, 500]),
      splitExpense(pending, [bruno.id, ana.id], [500, 500]),
    ];
    for (const bill of [...bills, settled]) await brunoActor.createExpense(bill);
    expect(await sharedSpendingSeenBy(anaActor, bruno.id)).toEqual({
      expenseCount: 1,
      totalCents: 3000,
      myShareCents: 1500,
      theirShareCents: 1500,
      lastBills: newestFirst(settled),
    });

    const debt = payment({ groupId: left, fromId: ana.id, toUserId: bruno.id, amountCents: 1500 });
    await anaActor.recordSettlement(debt);
    await expectActorsAgree([anaActor, brunoActor], left, [expenseFact(settled), paymentFact(debt)]);
    expect((await anaActor.client.rpc("leave_group", { p_group_id: left })).error).toBeNull();
    expect(await sharedSpendingSeenBy(anaActor, bruno.id)).toEqual(NOTHING_SHARED);
    expect(await sharedSpendingSeenBy(brunoActor, ana.id)).toEqual({
      expenseCount: 2,
      totalCents: 4000,
      myShareCents: 2000,
      theirShareCents: 2000,
      lastBills: newestFirst(settled, bills[1]),
    });
  });

  it("reads totals and shares from the current version after an edit", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const bill = splitExpense(groupId, [ana.id, bruno.id], [1500, 1500]);
    await anaActor.createExpense(bill);
    const { header, payload } = splitExpense(groupId, [ana.id, bruno.id], [2000, 2000]);
    await anaActor.editExpense({ ...bill, expectedVersionNo: 1, header, payload });
    await expectActorsAgree([anaActor, brunoActor], groupId, [
      expenseFact({ ...bill, payload }, { versionNo: 2, status: "active" }),
    ]);
    expect(await sharedSpendingSeenBy(anaActor, bruno.id)).toEqual({
      expenseCount: 1,
      totalCents: 4000,
      myShareCents: 2000,
      theirShareCents: 2000,
      lastBills: newestFirst(bill),
    });
  });

  it("refuses a caller with no session and publishes no total", async () => {
    const target = crypto.randomUUID();
    useAppStore.getState().reset();
    browser.client = null;
    await expect(loadSharedSpending(target)).rejects.toMatchObject({ code: "unauthenticated" });
    expect(useAppStore.getState().sharedSpending[target]).toBeUndefined();
  });
});
