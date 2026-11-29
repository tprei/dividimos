import { describe, expect, it } from "vitest";
import type { GuestClaimPreview } from "@/lib/e2ee/claim-preview";
import { decodeAssignmentRoomView } from "@/lib/ledger/decode-assignment-room";
import type { AppendExpenseEditInput, AppendNewExpenseInput } from "@/lib/sync/ledger-write";
import type { E2eeActor, RoomVersionInput } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpenseWithGuest } from "@/test/e2ee-actor-fixtures";
import { anonymousVisitor, openActorRoom, readActorRoomBill } from "@/test/e2ee-actor-room";
import { actorRpcValue, actorRpcVoid } from "@/test/e2ee-actor-rpc";
import {
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  createTestUsers,
  equalSplitPayload,
  expectRpcError,
  withPg,
  type TestUser,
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

async function blockedRoomSetup() {
  const [ana, bruno, carla, dave] = await createTestUsers(4);
  const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
  const [host, seated, member, outsider] = await Promise.all([ana, bruno, carla, dave].map(createE2eeActor));
  const anon = anonymousVisitor();
  const room = await openActorRoom(host, {
    hostName: ana.name, groupTarget: { kind: "existing", groupId },
    header: { title: "Rodízio", occurredOn: "2026-11-27", serviceFeeBasisPoints: 0, fixedFeeCents: 0 },
    items: [{ description: "Rodízio", quantityMilliunits: 1_000, unitPriceCents: 3_000, totalPriceCents: 3_000 }],
  });
  const entered = await room.enter(seated.client);
  const guest = await room.join(anon, "Convidada");
  await room.claim(0, [room.hostParticipantId, entered.participantId, guest.participantId]
    .map((participantId) => ({ participantId, ticks: 40_000 })));
  const prepared = await host.prepareRoomFinalize({
    view: await room.close(), roomKey: room.roomKey, payers: [{ participantIndex: 0, amountCents: 3_000 }],
  });
  await prepared.send();
  for (const blocked of [bruno, carla, dave]) await block(host, blocked.id);
  const guests = prepared.payload.participants.filter((participant) => participant.kind === "guest");
  function roomEdit(users: readonly TestUser[], shares: number[]): RoomVersionInput {
    const participants = [...users.map(({ id }) => ({ kind: "user" as const, userId: id })), ...guests];
    const names = [...users.map(({ name }) => name), ...guests.map(({ displayName }) => displayName)];
    return {
      roomId: room.roomId, roomKey: room.roomKey, participantIndexes: prepared.participantIndexes,
      bill: { ...prepared.bill, itemAssignments: null, shares, participants: names.map((displayName, participantIndex) => ({
        participantIndex, displayName, avatarUrl: null, isGuest: participantIndex >= users.length,
      })) },
      write: { kind: "edit", input: {
        groupId, expenseId: room.roomId, expectedVersionNo: 1, header: prepared.header,
        payload: { ...prepared.payload, participants, shares, itemAssignments: null },
      } },
    };
  }
  async function guestSees() {
    const { completion } = await readActorRoomBill(anon, { roomId: room.roomId, roomKey: room.roomKey, memberToken: guest.memberToken });
    const { room: view } = actorRpcValue(await anon.rpc("get_assignment_room", {
      p_room_id: room.roomId, p_member_token: guest.memberToken,
    }), decodeAssignmentRoomView);
    return { versionNo: completion.versionNo, revision: view.revision };
  }
  return { ana, bruno, carla, host, seated, member, outsider, groupId, room, guest, roomEdit, guestSees };
}

describe.skipIf(!isIntegrationTestReady)("blocked expenses — encrypted room", () => {
  it("refuses a host's room version that adds a newly blocked account before any append", async () => {
    const { ana, bruno, carla, host, room, roomEdit, guestSees } = await blockedRoomSetup();
    const before = await guestSees();

    await expect((await host.prepareRoomVersion(roomEdit([ana, bruno, carla], [750, 750, 750, 750]))).send())
      .rejects.toMatchObject({ code: "member_excluded" });
    expect(await guestSees()).toEqual(before);
    expect((await host.history(room.roomId)).versions).toHaveLength(1);
  });

  it("accepts a room version that only carries the blocked party over", async () => {
    const { ana, bruno, host, seated, groupId, roomEdit, guestSees } = await blockedRoomSetup();

    const edited = await (await host.prepareRoomVersion(roomEdit([ana, bruno], [1_500, 1_000, 500]))).send();
    expect(edited.versionNo).toBe(2);
    expect(await guestSees()).toMatchObject({ versionNo: 2 });
    expect((await expectActorsAgree([host, seated], groupId)).balances).toEqual(expect.arrayContaining([
      { kind: "user", participantId: ana.id, netCents: 1_500 },
      { kind: "user", participantId: bruno.id, netCents: -1_000 },
    ]));
  });

  it("refuses a blocked raw room append independently of the fold", async () => {
    const { ana, bruno, carla, host, seated, member, groupId, room, roomEdit } = await blockedRoomSetup();

    const { args } = await host.prepareRoomVersion(roomEdit([ana, bruno, carla], [750, 750, 750, 750]));
    expect(await expectRpcError(host.client.rpc("append_room_expense_version", {
      p_room_id: room.roomId, p_version: args, p_room_bill_ct: "\\xab",
    }))).toBe("member_excluded");
    const projection = await expectActorsAgree([host, seated, member], groupId);
    expect(projection.expenses).toEqual([expect.objectContaining({ expenseId: room.roomId, versionNo: 1 })]);
    expect(projection.balances).toEqual(expect.arrayContaining([
      { kind: "user", participantId: ana.id, netCents: 2_000 },
      { kind: "user", participantId: bruno.id, netCents: -1_000 },
    ]));
  });

  it("refuses a blocked claimer's room guest redemption and keeps the guest claimable", async () => {
    const { host, outsider, groupId, room, guest } = await blockedRoomSetup();
    const [eva] = await createTestUsers(1);
    const claimer = await createE2eeActor(eva);

    expect(await expectRpcError(outsider.client.rpc("redeem_assignment_room_ledger_guest", {
      p_room_id: room.roomId, p_member_token: guest.memberToken,
    }))).toBe("member_excluded");
    expect((await claimer.roomLedgerCompletion({ roomId: room.roomId, memberToken: guest.memberToken })).action)
      .toEqual({ kind: "claim_guest" });
    expect(await claimer.redeemRoomLedgerGuest({ roomId: room.roomId, memberToken: guest.memberToken, roomKey: room.roomKey }))
      .toMatchObject({ groupId, expenseId: room.roomId });
    expect((await expectActorsAgree([host, claimer], groupId)).balances)
      .toContainEqual({ kind: "user", participantId: eva.id, netCents: -1_000 });
  });
});
