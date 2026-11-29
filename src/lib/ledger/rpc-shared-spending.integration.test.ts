import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  acceptInvitation,
  authenticateAs,
  createE2eeActor,
  createExpense,
  createGroupWithMembers,
  createTestUser,
  createTestUsers,
  dmArgs,
  equalSplitPayload,
  expectRpcError,
  rpcDecoded,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { decodeMutationAck } from "@/lib/ledger/decode";
import { advanceAuthGeneration } from "@/lib/sync/client";
import { refreshLedgerSharedSpending } from "@/lib/sync/encrypted-ledger-refresh";
import { useAppStore } from "@/stores/app-store";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, expenseFact, payment, paymentFact, splitExpense } from "@/test/e2ee-actor-fixtures";
import { enterBrowserAs } from "@/test/e2ee-browser";
import type { Database } from "@/types/database";

type BrowserRpc = SupabaseClient<Database>["rpc"];
const browser = vi.hoisted((): { client: SupabaseClient<Database> | null } => ({ client: null }));

vi.mock("@supabase/ssr", () => ({
  createBrowserClient: () => ({
    rpc: (...args: Parameters<BrowserRpc>) => {
      if (browser.client === null) throw new Error("the browser has no session");
      return browser.client.rpc(...args);
    },
  }),
}));

interface SharedSpending {
  expenseCount: number;
  totalCents: number;
  myShareCents: number;
  theirShareCents: number;
}

type RpcResult<T> = { data: T | null; error: { message: string } | null };

async function rpcOk<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as RpcResult<T>;
  if (error) {
    throw new Error(`${fn} failed: ${error.message}`);
  }
  return data as T;
}

async function rpcErrorCode(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<string> {
  return expectRpcError(Promise.resolve(client.rpc(fn, args)));
}

async function anonRpc(fn: string, args: Record<string, unknown>): Promise<void> {
  const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      "content-type": "application/json",
    },
    body: JSON.stringify(args),
  });
  const body = (await response.json()) as { message?: string };
  expect(response.ok).toBe(false);
  expect(body.message).toMatch(new RegExp(`permission denied for function ${fn}`));
}

async function createDmExpense(
  initiator: TestUser,
  counterparty: TestUser,
  totalCents: number,
): Promise<string> {
  const dm = await rpcOk<{ groupId: string }>(
    authenticateAs(initiator),
    "get_or_create_dm",
    { p_user_id: counterparty.id },
  );
  await acceptInvitation(counterparty, dm.groupId);
  await createExpense(initiator, {
    groupId: dm.groupId,
    totalCents,
    payload: equalSplitPayload([initiator.id, counterparty.id], totalCents),
  });
  return dm.groupId;
}

describe.skipIf(!isIntegrationTestReady)("shared spending — summary", () => {
  it("counts only active co-participated expenses across group and dm, with exact shares", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createGroupWithMembers(ana, [bruno, carla]);
    const anaClient = authenticateAs(ana);
    const brunoClient = authenticateAs(bruno);

    await createExpense(ana, {
      groupId,
      totalCents: 3000,
      payload: equalSplitPayload([ana.id, bruno.id], 3000),
    });
    await createExpense(ana, {
      groupId,
      totalCents: 2400,
      payload: equalSplitPayload([ana.id, carla.id], 2400),
    });
    const removed = await createExpense(bruno, {
      groupId,
      totalCents: 1001,
      payload: equalSplitPayload([ana.id, bruno.id], 1001),
    });
    await rpcOk(brunoClient, "delete_expense", { p_expense_id: removed.expenseId });
    await createDmExpense(ana, bruno, 2001);

    expect(
      await rpcOk<SharedSpending>(anaClient, "get_shared_spending", { p_user_id: bruno.id }),
    ).toEqual({ expenseCount: 2, totalCents: 5001, myShareCents: 2501, theirShareCents: 2500 });

    expect(
      await rpcOk<SharedSpending>(brunoClient, "get_shared_spending", { p_user_id: ana.id }),
    ).toEqual({ expenseCount: 2, totalCents: 5001, myShareCents: 2500, theirShareCents: 2501 });
  });

  it("excludes expenses from groups the caller does not belong to", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createGroupWithMembers(bruno, [carla]);
    await createExpense(bruno, {
      groupId,
      totalCents: 1000,
      payload: equalSplitPayload([bruno.id, carla.id], 1000),
    });

    expect(
      await rpcOk<SharedSpending>(authenticateAs(ana), "get_shared_spending", {
        p_user_id: bruno.id,
      }),
    ).toEqual({ expenseCount: 0, totalCents: 0, myShareCents: 0, theirShareCents: 0 });
  });

  it("stops counting once the caller is no longer an accepted member", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(ana, [bruno]);
    const anaClient = authenticateAs(ana);

    await createExpense(ana, {
      groupId,
      totalCents: 3000,
      payload: equalSplitPayload([ana.id, bruno.id], 3000),
    });
    expect(
      await rpcOk<SharedSpending>(anaClient, "get_shared_spending", { p_user_id: bruno.id }),
    ).toEqual({ expenseCount: 1, totalCents: 3000, myShareCents: 1500, theirShareCents: 1500 });

    await withPg(async (client) => {
      await client.query(
        "update public.group_members set status = 'invited' where group_id = $1 and user_id = $2",
        [groupId, ana.id],
      );
    });

    expect(
      await rpcOk<SharedSpending>(anaClient, "get_shared_spending", { p_user_id: bruno.id }),
    ).toEqual({ expenseCount: 0, totalCents: 0, myShareCents: 0, theirShareCents: 0 });
  });

  it("reads totals and shares from the current version after an edit", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(ana, [bruno]);
    const anaClient = authenticateAs(ana);

    const created = await createExpense(ana, {
      groupId,
      totalCents: 3000,
      payload: equalSplitPayload([ana.id, bruno.id], 3000),
    });

    await rpcOk<{ groupId: string }>(anaClient, "edit_expense", {
      p_expense_id: created.expenseId,
      p_expected_version_no: created.versionNo,
      p_occurred_on: new Date().toISOString().slice(0, 10),
      p_title: "Despesa",
      p_merchant_name: null,
      p_expense_type: "single_amount",
      p_total_cents: 4000,
      p_service_fee_bps: 0,
      p_fixed_fee_cents: 0,
      p_payload: equalSplitPayload([ana.id, bruno.id], 4000),
    });

    expect(
      await rpcOk<SharedSpending>(anaClient, "get_shared_spending", { p_user_id: bruno.id }),
    ).toEqual({ expenseCount: 1, totalCents: 4000, myShareCents: 2000, theirShareCents: 2000 });
  });

  it("rejects self and null targets and anonymous callers", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const anaClient = authenticateAs(ana);

    expect(
      await rpcErrorCode(anaClient, "get_shared_spending", { p_user_id: ana.id }),
    ).toBe("invalid_argument");
    expect(await rpcErrorCode(anaClient, "get_shared_spending", { p_user_id: null })).toBe(
      "invalid_argument",
    );
    await anonRpc("get_shared_spending", { p_user_id: bruno.id });
  });

  it("returns all zeros for an unknown user id", async () => {
    const ana = await createTestUser();

    expect(
      await rpcOk<SharedSpending>(authenticateAs(ana), "get_shared_spending", {
        p_user_id: crypto.randomUUID(),
      }),
    ).toEqual({ expenseCount: 0, totalCents: 0, myShareCents: 0, theirShareCents: 0 });
  });
});

const NOTHING_SHARED: SharedSpending = { expenseCount: 0, totalCents: 0, myShareCents: 0, theirShareCents: 0 };

async function sharedSpendingSeenBy(viewer: E2eeActor, otherUserId: string): Promise<SharedSpending | undefined> {
  advanceAuthGeneration();
  browser.client = viewer.client;
  await enterBrowserAs(viewer);
  await refreshLedgerSharedSpending(otherUserId);
  return useAppStore.getState().sharedSpending[otherUserId];
}

describe.skipIf(!isIntegrationTestReady)("encrypted shared spending", () => {
  it("sums only active bills both users share across accepted groups and DMs, per viewer", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const [anaActor, brunoActor, carlaActor] = await Promise.all([ana, bruno, carla].map((user) => createE2eeActor(user)));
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
      expenseFact(shared), expenseFact(withCarla), expenseFact(removed, { versionNo: deletion.versionNo, status: "deleted" }),
    ]);
    await expectActorsAgree([anaActor, brunoActor], dm.groupId, [expenseFact(direct)]);

    expect(await sharedSpendingSeenBy(anaActor, bruno.id))
      .toEqual({ expenseCount: 2, totalCents: 5001, myShareCents: 2501, theirShareCents: 2500 });
    expect(await sharedSpendingSeenBy(brunoActor, ana.id))
      .toEqual({ expenseCount: 2, totalCents: 5001, myShareCents: 2500, theirShareCents: 2501 });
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
    const bills = [splitExpense(outside, [bruno.id, carla.id], [500, 500]), splitExpense(pending, [bruno.id, ana.id], [500, 500])];
    for (const bill of [...bills, settled]) await brunoActor.createExpense(bill);
    expect(await sharedSpendingSeenBy(anaActor, bruno.id))
      .toEqual({ expenseCount: 1, totalCents: 3000, myShareCents: 1500, theirShareCents: 1500 });

    const debt = payment({ groupId: left, fromId: ana.id, toUserId: bruno.id, amountCents: 1500 });
    await anaActor.recordSettlement(debt);
    await expectActorsAgree([anaActor, brunoActor], left, [expenseFact(settled), paymentFact(debt)]);
    expect((await anaActor.client.rpc("leave_group", { p_group_id: left })).error).toBeNull();
    expect(await sharedSpendingSeenBy(anaActor, bruno.id)).toEqual(NOTHING_SHARED);
    expect(await sharedSpendingSeenBy(brunoActor, ana.id))
      .toEqual({ expenseCount: 2, totalCents: 4000, myShareCents: 2000, theirShareCents: 2000 });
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
    expect(await sharedSpendingSeenBy(anaActor, bruno.id))
      .toEqual({ expenseCount: 1, totalCents: 4000, myShareCents: 2000, theirShareCents: 2000 });
  });
});
