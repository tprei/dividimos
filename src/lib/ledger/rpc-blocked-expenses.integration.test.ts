import { describe, expect, it } from "vitest";
import type { GuestClaimPreview } from "@/lib/e2ee/claim-preview";
import type { AppendExpenseEditInput, AppendNewExpenseInput } from "@/lib/sync/ledger-write";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpenseWithGuest } from "@/test/e2ee-actor-fixtures";
import { actorRpcVoid } from "@/test/e2ee-actor-rpc";
import {
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  createTestUsers,
  equalSplitPayload,
  expectRpcError,
  withPg,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { ExpenseHeader, ExpensePayload } from "@/types/ledger";

const preview: GuestClaimPreview = {
  v: 1,
  displayName: "Convidada",
  expenseTitle: "Almoço",
  shareCents: 800,
};

function header(title: string, totalCents: number): ExpenseHeader {
  return {
    title,
    occurredOn: "2026-11-26",
    expenseType: "single_amount",
    merchantName: null,
    totalCents,
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
  };
}

function newExpense(
  groupId: string,
  title: string,
  totalCents: number,
  payload: ExpensePayload,
): AppendNewExpenseInput {
  return {
    groupId,
    expenseId: crypto.randomUUID(),
    clientId: crypto.randomUUID(),
    assignmentRoomId: null,
    receiptAccessKey: null,
    header: header(title, totalCents),
    payload,
  };
}

function edit(
  groupId: string,
  expenseId: string,
  expectedVersionNo: number,
  title: string,
  totalCents: number,
  payload: ExpensePayload,
): AppendExpenseEditInput {
  return { groupId, expenseId, expectedVersionNo, header: header(title, totalCents), payload };
}

async function block(blocker: E2eeActor, blockedId: string): Promise<void> {
  await actorRpcVoid(await blocker.client.rpc("block_user", { p_user_id: blockedId }));
}

async function outsiderSetup() {
  const [ana, bruno, dave] = await createTestUsers(3);
  const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
  const [anaActor, daveActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(dave)]);
  const { expenseId } = await anaActor.createExpense(
    newExpense(groupId, "Almoço", 4000, equalSplitPayload([ana.id, bruno.id], 4000)),
  );
  await block(daveActor, ana.id);
  return { ana, bruno, dave, groupId, anaActor, daveActor, expenseId };
}

describe.skipIf(!isIntegrationTestReady)("blocked expenses — participants", () => {
  it("rejects a new expense that includes a blocked participant", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    await block(anaActor, bruno.id);

    await expect(
      anaActor.createExpense(newExpense(groupId, "Ana e Bruno", 3000, equalSplitPayload([ana.id, bruno.id], 3000))),
    ).rejects.toMatchObject({ code: "member_excluded" });
    expect((await expectActorsAgree([anaActor, brunoActor], groupId)).expenses).toEqual([]);
  });

  it("rejects an edit that adds a blocked participant", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const anaActor = await createE2eeActor(ana);
    const { expenseId } = await anaActor.createExpense(
      newExpense(groupId, "Ana e Carla", 3000, equalSplitPayload([ana.id, carla.id], 3000)),
    );
    await block(anaActor, bruno.id);

    await expect(
      anaActor.editExpense(
        edit(groupId, expenseId, 1, "Ana, Carla e Bruno", 4000, equalSplitPayload([ana.id, carla.id, bruno.id], 4000)),
      ),
    ).rejects.toMatchObject({ code: "member_excluded" });
    expect((await anaActor.history(expenseId)).versions).toHaveLength(1);
  });

  it("rejects an expense created by a blocked participant with the blocker", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    await block(anaActor, bruno.id);

    await expect(
      brunoActor.createExpense(newExpense(groupId, "Bruno com ana", 2000, equalSplitPayload([bruno.id, ana.id], 2000))),
    ).rejects.toMatchObject({ code: "member_excluded" });
    expect((await expectActorsAgree([anaActor, brunoActor], groupId)).expenses).toEqual([]);
  });

  it("rejects a raw append that includes a blocked participant", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const anaActor = await createE2eeActor(ana);
    await block(anaActor, bruno.id);

    const { args } = await anaActor.prepareExpense(
      newExpense(groupId, "Ana e Bruno", 3000, equalSplitPayload([ana.id, bruno.id], 3000)),
    );
    expect(await expectRpcError(anaActor.client.rpc("append_expense_version", args))).toBe("member_excluded");
    expect((await expectActorsAgree([anaActor], groupId)).expenses).toEqual([]);
  });

  it("keeps a carried-over blocked participant in an edit without rechecking them", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const { expenseId } = await anaActor.createExpense(
      newExpense(groupId, "Jantar", 10000, equalSplitPayload([ana.id, bruno.id], 10000)),
    );
    await block(anaActor, bruno.id);

    const edited = await anaActor.editExpense(
      edit(groupId, expenseId, 1, "Jantar ajustado", 8000, equalSplitPayload([ana.id, bruno.id], 8000)),
    );
    expect(edited.versionNo).toBe(2);
    expect((await anaActor.history(expenseId)).versions).toHaveLength(2);
    const projection = await expectActorsAgree([anaActor, brunoActor], groupId);
    expect(projection.balances).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: ana.id, netCents: 4000 },
        { kind: "user", participantId: bruno.id, netCents: -4000 },
      ]),
    );
  });

  it("rejects re-adding a blocked participant that an earlier edit removed", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const anaActor = await createE2eeActor(ana);
    const { expenseId } = await anaActor.createExpense(
      newExpense(groupId, "Jantar", 10000, equalSplitPayload([ana.id, bruno.id], 10000)),
    );
    await block(anaActor, bruno.id);
    const removed = await anaActor.editExpense(
      edit(groupId, expenseId, 1, "Só Ana", 5000, equalSplitPayload([ana.id], 5000)),
    );
    expect(removed.versionNo).toBe(2);

    await expect(
      anaActor.editExpense(
        edit(groupId, expenseId, 2, "Jantar de novo", 10000, equalSplitPayload([ana.id, bruno.id], 10000)),
      ),
    ).rejects.toMatchObject({ code: "member_excluded" });
    expect((await anaActor.history(expenseId)).versions).toHaveLength(2);
  });

  it("moves a claimed guest's share onto the claimant with no guest balance row", async () => {
    const [ana, carla] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [carla] });
    const [anaActor, carlaActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(carla)]);
    const guestId = crypto.randomUUID();
    const expense = lunchExpenseWithGuest({ groupId, payerId: ana.id, guestId });
    const { expenseId } = await anaActor.createExpense(expense);
    const credential = await (
      await prepareActorClaim(anaActor, { groupId, guestId, versionNo: 1, epoch: 1, preview })
    ).send();
    await carlaActor.claimGuest(credential);

    const edited = await anaActor.editExpense(edit(groupId, expenseId, 1, "Almoço ajustado", 1600, expense.payload));
    expect(edited.versionNo).toBe(2);
    const projection = await expectActorsAgree([anaActor, carlaActor], groupId);
    expect(projection.balances).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: ana.id, netCents: 800 },
        { kind: "user", participantId: carla.id, netCents: -800 },
      ]),
    );
    expect(projection.balances.some((row) => row.kind === "guest")).toBe(false);
  });

  it("applies the block check to a claimed guest identity when its user is re-added", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const guestId = crypto.randomUUID();
    const expense = lunchExpenseWithGuest({ groupId, payerId: ana.id, guestId });
    const { expenseId } = await anaActor.createExpense(expense);
    const credential = await (
      await prepareActorClaim(anaActor, { groupId, guestId, versionNo: 1, epoch: 1, preview })
    ).send();
    await brunoActor.claimGuest(credential);
    await block(anaActor, bruno.id);

    const retained = await anaActor.editExpense(edit(groupId, expenseId, 1, "Almoço ajustado", 1600, expense.payload));
    expect(retained.versionNo).toBe(2);
    const removed = await anaActor.editExpense(
      edit(groupId, expenseId, 2, "Sem o slot do Zé", 1600, equalSplitPayload([ana.id], 1600)),
    );
    expect(removed.versionNo).toBe(3);

    await expect(
      anaActor.editExpense(
        edit(groupId, expenseId, 3, "Almoço com Bruno", 1600, equalSplitPayload([ana.id, bruno.id], 1600)),
      ),
    ).rejects.toMatchObject({ code: "member_excluded" });
    expect((await anaActor.history(expenseId)).versions).toHaveLength(3);
  });

  it("restores a deleted expense with its blocked participant still on it", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [anaActor, brunoActor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    const { expenseId } = await anaActor.createExpense(
      newExpense(groupId, "Jantar", 10000, equalSplitPayload([ana.id, bruno.id], 10000)),
    );
    await block(anaActor, bruno.id);

    await anaActor.deleteExpense({ expenseId, groupId });
    await anaActor.restoreExpense({ expenseId, groupId });
    const projection = await expectActorsAgree([anaActor, brunoActor], groupId);
    const restored = projection.expenses.find((expense) => expense.expenseId === expenseId);
    expect(restored?.shares.map((share) => share.id).sort()).toEqual([ana.id, bruno.id].sort());
    expect(projection.balances).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: ana.id, netCents: 5000 },
        { kind: "user", participantId: bruno.id, netCents: -5000 },
      ]),
    );
  });

  it("rejects a new group that invites a blocked user and leaves no group row", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const anaActor = await createE2eeActor(ana);
    await block(anaActor, bruno.id);

    const args = await createGroupArgs(ana, "Grupo novo", [bruno.id]);
    expect(await expectRpcError(anaActor.client.rpc("create_group", args))).toBe("member_excluded");
    const { rows } = await withPg((pg) =>
      pg.query<{ count: string }>(
        "select count(*)::text as count from public.groups where creator_id = $1 and name = 'Grupo novo'",
        [ana.id],
      ),
    );
    expect(rows).toEqual([{ count: "0" }]);
  });

  it("rolls back the live create_expense_with_group when its member list contains a blocked target", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const anaClient = authenticateAs(ana);
    expect((await anaClient.rpc("block_user", { p_user_id: bruno.id })).error).toBeNull();
    const clientId = crypto.randomUUID();
    expect(await expectRpcError(anaClient.rpc("create_expense_with_group", {
      p_client_id: clientId, p_group_name: "Grupo novo", p_member_ids: [bruno.id], p_occurred_on: "2026-11-26",
      p_title: "Primeira conta", p_merchant_name: "Cantina", p_expense_type: "single_amount", p_total_cents: 6000,
      p_service_fee_bps: 0, p_fixed_fee_cents: 0, p_payload: equalSplitPayload([ana.id, bruno.id], 6000),
    }))).toBe("member_excluded");
    const { rows } = await withPg((pg) => pg.query<{ groups: number; expenses: number }>(
      `select (select count(*)::int from public.groups where creator_id = $1 and name = 'Grupo novo') as groups,
              (select count(*)::int from public.expenses where client_id = $2) as expenses`,
      [ana.id, clientId],
    ));
    expect(rows).toEqual([{ groups: 0, expenses: 0 }]);
  });

  it("rejects a new expense from a non-member", async () => {
    const { dave, groupId, daveActor, anaActor, expenseId } = await outsiderSetup();

    await expect(
      daveActor.createExpense(newExpense(groupId, "Dave", 1000, equalSplitPayload([dave.id], 1000))),
    ).rejects.toMatchObject({ code: "not_a_member" });
    expect((await anaActor.history(expenseId)).versions).toHaveLength(1);
  });

  it("rejects an edit to an existing expense from a non-member", async () => {
    const { ana, bruno, groupId, daveActor, anaActor, expenseId } = await outsiderSetup();

    await expect(
      daveActor.editExpense(
        edit(groupId, expenseId, 1, "Dave edita", 4000, equalSplitPayload([ana.id, bruno.id], 4000)),
      ),
    ).rejects.toMatchObject({ code: "not_a_member" });
    expect((await anaActor.history(expenseId)).versions).toHaveLength(1);
  });

  it("rejects a raw append from a non-member", async () => {
    const { ana, groupId, daveActor, anaActor, expenseId } = await outsiderSetup();

    const { args } = await anaActor.prepareExpense(newExpense(groupId, "Raw", 1000, equalSplitPayload([ana.id], 1000)));
    expect(await expectRpcError(daveActor.client.rpc("append_expense_version", args))).toBe("not_a_member");
    expect((await anaActor.history(expenseId)).versions).toHaveLength(1);
  });
});
