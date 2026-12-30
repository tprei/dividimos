import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { prepareActorKeyedRoom } from "@/test/e2ee-actor-room";
import { createE2eeActor, createTestUsers, expectRpcError, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";

function anonClient(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("the anon client needs the Supabase URL and anon key");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function openRoom(host: E2eeActor, displayName: string): Promise<string> {
  const room = await prepareActorKeyedRoom(host, {
    groupTarget: { kind: "new", name: "Jantar" },
    header: { title: "Jantar", occurredOn: "2026-11-27", serviceFeeBasisPoints: 0, fixedFeeCents: 0, discountCents: 0 },
    items: [
      {
        description: "Pizza",
        quantityMilliunits: 1_000,
        unitPriceCents: 3_000,
        totalPriceCents: 3_000,
        splitMode: "per_unit",
      },
    ],
    participants: [{ id: crypto.randomUUID(), displayName, userId: host.userId }],
  });
  await room.send();
  return room.roomId;
}

describe.skipIf(!isIntegrationTestReady)("ledger expense append scope", () => {
  it("keeps ordinary creates, edits and replays on the public append", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [author, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const expense = lunchExpense(groupId, [ana.id, bruno.id]);
    await author.createExpense(expense);

    const edit = await author.prepareEdit({
      groupId,
      expenseId: expense.expenseId,
      expectedVersionNo: 1,
      header: expense.header,
      payload: { ...expense.payload, shares: [600, 1_000] },
    });
    const first = await edit.send();
    expect(first).toMatchObject({ expenseId: expense.expenseId, versionNo: 2 });
    expect(first.eventId).not.toBeNull();
    expect(await edit.send()).toEqual({ ...first, eventId: null });
    await expectActorsAgree([author, peer], groupId, {
      balances: [
        { kind: "user" as const, participantId: ana.id, netCents: 1_000 },
        { kind: "user" as const, participantId: bruno.id, netCents: -1_000 },
      ].sort((a, b) => (a.participantId < b.participantId ? -1 : 1)),
      pairwiseEdges: [{ fromKind: "user", fromId: bruno.id, toId: ana.id, amountCents: 1_000 }],
    });
  });

  it("reserves room ids for the room's own version and hides the room writer", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, peer, outsider] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    const roomId = await openRoom(host, ana.name);

    const asClientId = await host.prepareExpense({ ...lunchExpense(groupId, [ana.id]), clientId: roomId });
    const asExpenseId = await host.prepareExpense({ ...lunchExpense(groupId, [ana.id]), expenseId: roomId });
    for (const prepared of [asClientId, asExpenseId]) {
      expect(await expectRpcError(host.client.rpc("append_expense_version", prepared.args))).toBe("invalid_argument");
    }
    expect(await expectRpcError(outsider.client.rpc("append_expense_version", asClientId.args))).toBe("not_a_member");
    expect(await expectRpcError(anonClient().rpc("append_expense_version", asClientId.args))).toMatch(
      /permission denied/i,
    );

    const bound = { ...asClientId.args, p_assignment_room_id: roomId, p_room_bill_ct: "\\xab" };
    for (const client of [host.client, peer.client, anonClient()]) {
      expect(await expectRpcError(client.rpc("append_ledger_expense_version", bound))).toMatch(/permission denied/i);
    }
    expect((await expectActorsAgree([host, peer], groupId)).balances).toEqual([]);
  });

  it("refuses ordinary versions of an expense bound to a room", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [author, peer] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const expense = lunchExpense(groupId, [ana.id, bruno.id]);
    await author.createExpense(expense);
    const roomId = await openRoom(author, ana.name);
    const bindSql = "update public.assignment_rooms set ledger_expense_id = $1 where id = $2";

    await withPg((db) => db.query(bindSql, [expense.expenseId, roomId]));
    const edit = {
      groupId,
      expenseId: expense.expenseId,
      expectedVersionNo: 1,
      header: expense.header,
      payload: { ...expense.payload, shares: [600, 1_000] },
    };
    await expect(author.editExpense(edit)).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(peer.deleteExpense({ groupId, expenseId: expense.expenseId })).rejects.toMatchObject({
      code: "invalid_argument",
    });

    await withPg((db) => db.query(bindSql, [null, roomId]));
    expect((await author.editExpense(edit)).versionNo).toBe(2);
    await expectActorsAgree([author, peer], groupId);
  });
});
