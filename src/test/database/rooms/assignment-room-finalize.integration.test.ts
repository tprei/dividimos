import { describe, expect, it } from "vitest";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { equalBytes, fromPgBytea } from "@/shared/kernel/bytes";
import { openRoomBill } from "@/rooms/infrastructure/room-bill-format";
import type { AssignmentGroupTarget, CreateRoomInput } from "@/rooms/domain/room";
import { decodeRoomFinalizationParticipants } from "@/rooms/infrastructure/room-wire";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createE2eeActor, createTestUsers, expectRpcError, withPg } from "@/test/integration-helpers";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import type { ActorProjection, E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { anonymousVisitor, openActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";

const HEADER = {
  title: "Conta em terços",
  occurredOn: "2026-09-19",
  serviceFeeBasisPoints: 1_000,
  fixedFeeCents: 1,
  discountCents: 0,
};
const ITEMS: CreateRoomInput["items"] = [
  {
    description: "Prato compartilhado",
    quantityMilliunits: 1_000,
    unitPriceCents: 100,
    totalPriceCents: 100,
    splitMode: "per_unit",
  },
];

function joinToken(fill: string): string {
  return `armj1_${fill.repeat(43)}`;
}

const NEW_TARGET: AssignmentGroupTarget = { kind: "new", name: "Conta compartilhada" };
const HOST_PAYS = [{ participantIndex: 0, amountCents: 111 }];

function nets({ balances }: ActorProjection): Map<string, number> {
  return new Map(balances.map(({ participantId, netCents }) => [participantId, netCents]));
}

function guestIds(bindings: ReadonlyArray<{ kind: string; participantId: string }>): string[] {
  return bindings.flatMap(({ kind, participantId }) => (kind === "guest" ? [participantId] : []));
}

async function ledgerTrace(roomId: string) {
  const { rows } = await withPg((db) =>
    db.query<{ expenses: number; versions: number; guests: number; created: number }>(
      `select (select count(*)::int from public.ledger_expenses where client_id = $1) as expenses,
            (select count(*)::int from public.ledger_expense_versions where expense_id = $1) as versions,
            (select count(*)::int from public.ledger_guests where created_in_expense_id = $1) as guests,
            (select count(*)::int from public.group_events where ledger_expense_id = $1 and kind = 'expense_created') as created`,
      [roomId],
    ),
  );
  return rows[0];
}

async function membershipTrace(groupId: string, userId: string, roomId: string) {
  const { rows } = await withPg((db) =>
    db.query<{ members: number; joins: number; expenses: number }>(
      `select (select count(*)::int from public.group_members where group_id = $1 and user_id = $2) as members,
            (select count(*)::int from public.group_events
              where group_id = $1 and kind = 'member_joined' and subject_user_id = $2) as joins,
            (select count(*)::int from public.ledger_expenses where client_id = $3) as expenses`,
      [groupId, userId, roomId],
    ),
  );
  return rows[0];
}

async function memberStatuses(groupId: string): Promise<Map<string, string>> {
  const { rows } = await withPg((db) =>
    db.query<{ user_id: string; status: string }>(
      "select user_id, status::text from public.group_members where group_id = $1",
      [groupId],
    ),
  );
  return new Map(rows.map(({ user_id, status }) => [user_id, status]));
}

async function groupRows(groupId: string): Promise<number> {
  const { rows } = await withPg((db) =>
    db.query<{ count: number }>("select count(*)::int as count from public.groups where id = $1", [groupId]),
  );
  return rows[0].count;
}

async function threeWayRoom(host: E2eeActor, hostName: string, groupTarget: AssignmentGroupTarget) {
  const room = await openActorRoom(host, { hostName, groupTarget, header: HEADER, items: ITEMS });
  const anon = anonymousVisitor();
  const guests = [await room.join(anon, "Bia"), await room.join(anon, "Caio")];
  await room.claim(
    0,
    [room.hostParticipantId, ...guests.map(({ participantId }) => participantId)].map((participantId) => ({
      participantId,
      ticks: 40_000,
    })),
  );
  return { room, closed: await room.close() };
}

async function accountRoom(host: E2eeActor, hostName: string, joiner: E2eeActor, groupTarget: AssignmentGroupTarget) {
  const room = await openActorRoom(host, { hostName, groupTarget, header: HEADER, items: ITEMS });
  const joined = await room.join(joiner.client);
  await room.claim(0, [
    { participantId: room.hostParticipantId, ticks: 60_000 },
    { participantId: joined.participantId, ticks: 60_000 },
  ]);
  return { room, joined, closed: await room.close() };
}

describe.skipIf(!isIntegrationTestReady)("encrypted assignment room finalization", () => {
  it("creates one exact expense and makes retry side-effect free", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const { room, closed } = await threeWayRoom(host, ana.name, NEW_TARGET);
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });
    expect(prepared.payload.itemAssignments).toEqual([
      { itemIndex: 0, participantIndex: 0, amountCents: 34 },
      { itemIndex: 0, participantIndex: 1, amountCents: 33 },
      { itemIndex: 0, participantIndex: 2, amountCents: 33 },
    ]);
    expect(prepared.money.shares).toEqual([39, 36, 36]);

    const { room: finalized, ack } = await prepared.send();
    expect(finalized.room.status).toBe("finalized");
    expect(ack).toMatchObject({
      groupId: prepared.groupId,
      expenseId: room.roomId,
      versionNo: 1,
      eventId: expect.any(Number),
    });
    expect(await ledgerTrace(room.roomId)).toEqual({ expenses: 1, versions: 1, guests: 2, created: 1 });
    expect(nets(await expectActorsAgree([host], prepared.groupId))).toEqual(
      new Map([[ana.id, 72], ...guestIds(prepared.bindings).map((guestId): [string, number] => [guestId, -36])]),
    );

    expect(await prepared.send()).toMatchObject({ ack: { ...ack, eventId: null } });
    expect(await ledgerTrace(room.roomId)).toEqual({ expenses: 1, versions: 1, guests: 2, created: 1 });
  });

  it("rolls back the new keyed group for incomplete, stale and forged finalizations", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const open = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: NEW_TARGET,
      header: HEADER,
      items: ITEMS,
    });
    await expect(
      host.prepareRoomFinalize({ view: open.opened, roomKey: open.roomKey, payers: HOST_PAYS }),
    ).rejects.toMatchObject({ code: "room_incomplete" });

    const { room, closed } = await threeWayRoom(host, ana.name, NEW_TARGET);
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });
    const { args, bindings, guestKeyring } = prepared;
    const refusals: Array<[typeof args, string]> = [
      [{ ...args, p_expected_revision: closed.room.revision - 1 }, "stale_version"],
      [
        {
          ...args,
          p_bindings: bindings.map((binding) =>
            binding.kind === "guest" ? { ...binding, participantId: crypto.randomUUID() } : binding,
          ),
        },
        "invalid_argument",
      ],
      [{ ...args, p_guest_keyring: guestKeyring && { ...guestKeyring, epoch: 2 } }, "stale_epoch"],
      [{ ...args, p_new_group_profile_ct: undefined }, "invalid_argument"],
      [{ ...args, p_new_group_room_key: undefined }, "invalid_argument"],
    ];
    for (const [variant, code] of refusals) {
      expect(await expectRpcError(host.client.rpc("finalize_assignment_room", variant))).toBe(code);
    }
    const corrected = await room.claim(0, [{ participantId: room.hostParticipantId, ticks: 39_999 }]);
    expect(corrected.room.status).toBe("closed");
    expect(
      await expectRpcError(
        host.client.rpc("finalize_assignment_room", {
          ...args,
          p_expected_revision: corrected.room.revision,
        }),
      ),
    ).toBe("room_incomplete");

    expect(await groupRows(prepared.groupId)).toBe(0);
    expect(await ledgerTrace(room.roomId)).toEqual({ expenses: 0, versions: 0, guests: 0, created: 0 });
  });

  it("finalizes with the icons the room stored", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const stored = [{ ...ITEMS[0], icon: "plate" }];
    const storedBillItems = [
      {
        description: "Prato compartilhado",
        quantityMilliunits: 1_000,
        unitPriceCents: 100,
        totalPriceCents: 100,
        icon: "plate",
      },
    ];
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: NEW_TARGET,
      header: HEADER,
      items: stored,
    });
    await room.claim(0, [{ participantId: room.hostParticipantId, ticks: 120_000 }]);
    const prepared = await host.prepareRoomFinalize({
      view: await room.close(),
      roomKey: room.roomKey,
      payers: HOST_PAYS,
    });
    expect(prepared.content.items.map(({ icon }) => icon)).toEqual(["plate"]);
    expect(prepared.bill.items).toEqual(storedBillItems);

    await prepared.send();
    expect((await host.history(room.roomId)).contents.get(1)?.items.map(({ icon }) => icon)).toEqual(["plate"]);
    const { billCt } = await host.roomLedgerCompletion({ roomId: room.roomId });
    expect(
      (
        await openRoomBill({
          roomId: room.roomId,
          key: await importAeadKey(room.roomKey),
          versionNo: 1,
          lifecycle: "active",
          ct: fromPgBytea(billCt),
        })
      ).bill.items,
    ).toEqual(storedBillItems);
  });

  it("keeps an account share and makes that account a member of the new keyed group", async () => {
    const [ana, carla] = await createTestUsers(2);
    const [host, joiner] = await Promise.all([ana, carla].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, ana.name, joiner, NEW_TARGET);
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });
    expect(prepared.money.participants).toEqual([
      { kind: "user", userId: ana.id },
      { kind: "user", userId: carla.id },
    ]);

    const { ack } = await prepared.send();
    expect(await memberStatuses(ack.groupId)).toEqual(
      new Map([
        [ana.id, "accepted"],
        [carla.id, "accepted"],
      ]),
    );
    expect(await membershipTrace(ack.groupId, carla.id, room.roomId)).toEqual({ members: 1, joins: 1, expenses: 1 });
    expect(await ledgerTrace(room.roomId)).toMatchObject({ guests: 0 });
    expect(nets(await expectActorsAgree([host, joiner], ack.groupId))).toEqual(
      new Map([
        [ana.id, 55],
        [carla.id, -55],
      ]),
    );
  });

  it("joins a non-onboarded account as a guest and finalizes without inviting it", async () => {
    const [ana] = await createTestUsers(1);
    const [pending] = await createTestUsers(1, { onboarded: false });
    const host = await createE2eeActor(ana);
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: NEW_TARGET,
      header: HEADER,
      items: ITEMS,
    });
    const joined = await room.join(authenticateAs(pending), pending.name);
    expect(room.snapshot().participants.find(({ id }) => id === joined.participantId)).toMatchObject({
      displayName: pending.name,
      isGuest: true,
    });
    await room.claim(0, [
      { participantId: room.hostParticipantId, ticks: 60_000 },
      { participantId: joined.participantId, ticks: 60_000 },
    ]);
    const prepared = await host.prepareRoomFinalize({
      view: await room.close(),
      roomKey: room.roomKey,
      payers: HOST_PAYS,
    });
    const [guestId] = guestIds(prepared.bindings);
    expect(prepared.money.participants).toEqual([
      { kind: "user", userId: ana.id },
      { kind: "guest", guestId, displayName: pending.name },
    ]);

    const { ack } = await prepared.send();
    expect(await memberStatuses(ack.groupId)).toEqual(new Map([[ana.id, "accepted"]]));
    const { rows } = await withPg((db) =>
      db.query(
        "select user_id, ledger_guest_id from public.assignment_room_participants where room_id = $1 and id = $2",
        [room.roomId, joined.participantId],
      ),
    );
    expect(rows).toEqual([{ user_id: null, ledger_guest_id: guestId }]);
    expect(nets(await expectActorsAgree([host], ack.groupId))).toEqual(
      new Map([
        [ana.id, 55],
        [guestId, -55],
      ]),
    );
  });

  it("adds a joiner to an existing keyed group and leaves members alone", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, member, joiner] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, ana.name, joiner, { kind: "existing", groupId });
    const { ack } = await (
      await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS })
    ).send();

    expect(ack.groupId).toBe(groupId);
    expect(await memberStatuses(groupId)).toEqual(
      new Map([
        [ana.id, "accepted"],
        [bruno.id, "accepted"],
        [carla.id, "accepted"],
      ]),
    );
    expect(await membershipTrace(groupId, carla.id, room.roomId)).toEqual({ members: 1, joins: 1, expenses: 1 });
    expect(await membershipTrace(groupId, bruno.id, room.roomId)).toEqual({ members: 1, joins: 1, expenses: 1 });
    expect(nets(await expectActorsAgree([host, member, joiner], groupId))).toEqual(
      new Map([
        [ana.id, 55],
        [carla.id, -55],
      ]),
    );
  });

  it("makes a joiner with an older pending invitation a member", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], invited: [carla] });
    const [creator, host, joiner] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, bruno.name, joiner, { kind: "existing", groupId });
    await (await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS })).send();

    expect(await memberStatuses(groupId)).toEqual(
      new Map([
        [ana.id, "accepted"],
        [bruno.id, "accepted"],
        [carla.id, "accepted"],
      ]),
    );
    expect(await membershipTrace(groupId, carla.id, room.roomId)).toEqual({ members: 1, joins: 1, expenses: 1 });
    expect(nets(await expectActorsAgree([creator, host, joiner], groupId))).toEqual(
      new Map([
        [bruno.id, 55],
        [carla.id, -55],
      ]),
    );
  });

  it("only invites an account the host listed that never entered the room", async () => {
    const [ana, carla] = await createTestUsers(2);
    const [host] = await Promise.all([ana, carla].map(createE2eeActor));
    const listedId = crypto.randomUUID();
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: NEW_TARGET,
      header: HEADER,
      items: ITEMS,
      named: [{ id: listedId, displayName: carla.name, userId: carla.id }],
    });
    await room.claim(0, [
      { participantId: room.hostParticipantId, ticks: 60_000 },
      { participantId: listedId, ticks: 60_000 },
    ]);
    const { ack } = await (
      await host.prepareRoomFinalize({ view: await room.close(), roomKey: room.roomKey, payers: HOST_PAYS })
    ).send();

    expect(await memberStatuses(ack.groupId)).toEqual(
      new Map([
        [ana.id, "accepted"],
        [carla.id, "invited"],
      ]),
    );
    expect(await membershipTrace(ack.groupId, carla.id, room.roomId)).toEqual({ members: 1, joins: 0, expenses: 1 });
  });

  it("serves a finalized new-group room key to its members only", async () => {
    const [ana, carla, dani] = await createTestUsers(3);
    const [host, joiner, outsider] = await Promise.all([ana, carla, dani].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, ana.name, joiner, NEW_TARGET);
    const { ack } = await (
      await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS })
    ).send();

    expect((await host.client.rpc("get_assignment_room_key", { p_room_id: room.roomId })).data).toEqual({
      kind: "owner",
      ct: expect.stringMatching(/^\\x[0-9a-f]+$/),
    });
    expect(await expectRpcError(outsider.client.rpc("get_assignment_room_key", { p_room_id: room.roomId }))).toBe(
      "not_a_member",
    );
    expect((await joiner.client.rpc("get_assignment_room_key", { p_room_id: room.roomId })).data).toEqual({
      kind: "group",
      groupId: ack.groupId,
      epoch: 1,
      ct: expect.stringMatching(/^\\x[0-9a-f]+$/),
    });
    expect(equalBytes(await joiner.openRoomKey(room.roomId), room.roomKey)).toBe(true);
  });

  it("refuses new-group keys on an existing-group finalization", async () => {
    const [ana, carla] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const [host, joiner] = await Promise.all([ana, carla].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, ana.name, joiner, { kind: "existing", groupId });
    const { args } = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });

    for (const variant of [
      { ...args, p_new_group_profile_ct: "\\x01" },
      { ...args, p_new_group_room_key: { epoch: 1, ct: "\\x01" } },
    ]) {
      expect(await expectRpcError(host.client.rpc("finalize_assignment_room", variant))).toBe("invalid_argument");
    }
    expect(await membershipTrace(groupId, carla.id, room.roomId)).toEqual({ members: 0, joins: 0, expenses: 0 });
  });

  it("adds an account joiner only with the joiner's wraps", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, member, joiner] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, ana.name, joiner, { kind: "existing", groupId });
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });

    for (const wraps of [null, [], await host.wrapEpochs(groupId, [member.publicKey()])]) {
      expect(
        await expectRpcError(host.client.rpc("finalize_assignment_room", { ...prepared.args, p_invitee_wraps: wraps })),
      ).toBe("invalid_argument");
    }
    expect(await membershipTrace(groupId, carla.id, room.roomId)).toEqual({ members: 0, joins: 0, expenses: 0 });

    await prepared.send();
    const { rows } = await withPg((db) =>
      db.query(
        "select epoch, recipient_generation from public.keyring_wraps where group_id = $1 and recipient_id = $2",
        [groupId, carla.id],
      ),
    );
    expect(rows).toEqual([{ epoch: 1, recipient_generation: joiner.publicKey().generation }]);
  });

  it("rejects invitee wraps that are not a list", async () => {
    const [ana, carla] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const [host, joiner] = await Promise.all([ana, carla].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, ana.name, joiner, { kind: "existing", groupId });
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });

    expect(
      await expectRpcError(
        host.client.rpc("finalize_assignment_room", { ...prepared.args, p_invitee_wraps: { epoch: 1 } }),
      ),
    ).toBe("invalid_argument");
  });

  it("finalizes with null invitee wraps when the room invites no account", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const host = await createE2eeActor(ana);
    const { room, closed } = await threeWayRoom(host, ana.name, { kind: "existing", groupId });
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });

    const finalized = await host.client.rpc("finalize_assignment_room", { ...prepared.args, p_invitee_wraps: null });
    expect(finalized.error).toBeNull();
    expect(await ledgerTrace(room.roomId)).toEqual({ expenses: 1, versions: 1, guests: 2, created: 1 });
    expect(await memberStatuses(groupId)).toEqual(new Map([[ana.id, "accepted"]]));
  });

  it("rolls back the membership when the bindings are forged or the signed version is refused", async () => {
    const [ana, carla] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const [host, joiner] = await Promise.all([ana, carla].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, ana.name, joiner, { kind: "existing", groupId });
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });
    const demoted = prepared.bindings.map((binding) =>
      binding.participantId === carla.id
        ? { roomParticipantId: binding.roomParticipantId, kind: "guest", participantId: crypto.randomUUID() }
        : binding,
    );

    expect(
      await expectRpcError(host.client.rpc("finalize_assignment_room", { ...prepared.args, p_bindings: demoted })),
    ).toBe("stale_version");
    expect(
      await expectRpcError(
        host.client.rpc("finalize_assignment_room", {
          ...prepared.args,
          p_ledger: { ...prepared.ledger, p_epoch: 2 },
        }),
      ),
    ).toBe("stale_epoch");
    expect(await membershipTrace(groupId, carla.id, room.roomId)).toEqual({ members: 0, joins: 0, expenses: 0 });
  });

  it("adds nobody twice when a finalized room is retried", async () => {
    const [ana, carla] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const [host, joiner] = await Promise.all([ana, carla].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, ana.name, joiner, { kind: "existing", groupId });
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });
    const { ack } = await prepared.send();

    expect(await prepared.send()).toMatchObject({ ack: { ...ack, eventId: null } });
    expect(await membershipTrace(groupId, carla.id, room.roomId)).toEqual({ members: 1, joins: 1, expenses: 1 });
    expect(await ledgerTrace(room.roomId)).toEqual({ expenses: 1, versions: 1, guests: 0, created: 1 });
  });

  it("recovers a closed room when a participant loses group access", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: bruno, accepted: [ana, carla] });
    const [host, owner, joiner] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    const { room, joined, closed } = await accountRoom(host, ana.name, joiner, { kind: "existing", groupId });
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });
    expect((await owner.client.rpc("remove_member", { p_group_id: groupId, p_user_id: carla.id })).error).toBeNull();

    await expect(prepared.send()).rejects.toMatchObject({ code: "stale_version" });
    const routes = actorRpcValue(
      await host.client.rpc("get_room_finalization_participants", {
        p_room_id: room.roomId,
        p_expected_revision: closed.room.revision,
      }),
      decodeRoomFinalizationParticipants,
    );
    expect(routes).toContainEqual({ roomParticipantId: joined.participantId, userId: null });

    const corrected = room.track(
      await openSealedRoomView(
        actorRpcValue(
          await host.client.rpc("remove_assignment_room_participant", {
            p_room_id: room.roomId,
            p_participant_id: joined.participantId,
            p_expected_revision: closed.room.revision,
            p_join_token: joinToken("Z"),
          }),
          decodeSealedRoomView,
        ),
        await importAeadKey(room.roomKey),
      ),
    );
    expect(corrected.room.status).toBe("closed");
    const reassigned = await room.claim(0, [{ participantId: room.hostParticipantId, ticks: 120_000 }]);
    const stale = await host.prepareRoomFinalize({ view: reassigned, roomKey: room.roomKey, payers: HOST_PAYS });
    await expect(stale.send()).rejects.toMatchObject({ code: "epoch_rotation_required" });
    expect(await host.rotate(groupId)).toBe(2);

    const { ack } = await (
      await host.prepareRoomFinalize({ view: reassigned, roomKey: room.roomKey, payers: HOST_PAYS })
    ).send();
    expect(ack.groupId).toBe(groupId);
    expect(await membershipTrace(groupId, carla.id, room.roomId)).toMatchObject({ members: 0, expenses: 1 });
    expect((await expectActorsAgree([host, owner], groupId)).expenses).toEqual([
      expect.objectContaining({ expenseId: room.roomId, versionNo: 1, lifecycle: "active" }),
    ]);
  });

  it("refuses a host removed from the group and keeps the room id out of ordinary expenses", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const first = await threeWayRoom(host, ana.name, { kind: "existing", groupId });
    const prepared = await host.prepareRoomFinalize({
      view: first.closed,
      roomKey: first.room.roomKey,
      payers: HOST_PAYS,
    });
    await withPg((db) =>
      db.query("delete from public.group_members where group_id = $1 and user_id = $2", [groupId, ana.id]),
    );
    await expect(prepared.send()).rejects.toMatchObject({ code: "not_a_member" });

    const otherGroupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const second = await threeWayRoom(host, ana.name, { kind: "existing", groupId: otherGroupId });
    const colliding = await host.prepareExpense({
      ...lunchExpense(otherGroupId, [ana.id]),
      expenseId: second.room.roomId,
      clientId: second.room.roomId,
    });
    await expect(colliding.send()).rejects.toMatchObject({ code: "invalid_argument" });
    const { ack } = await (
      await host.prepareRoomFinalize({
        view: second.closed,
        roomKey: second.room.roomKey,
        payers: HOST_PAYS,
      })
    ).send();
    expect(ack).toMatchObject({ groupId: otherGroupId, expenseId: second.room.roomId });
    expect(await ledgerTrace(second.room.roomId)).toEqual({ expenses: 1, versions: 1, guests: 2, created: 1 });
  });

  it("serializes finalization against a host correction", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const { room, closed } = await threeWayRoom(host, ana.name, NEW_TARGET);
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });
    const [item] = closed.room.items;

    const race = await forceLockContentionRace(
      process.env.SUPABASE_DB_URL ?? "",
      {
        lockSql: "select id from public.assignment_rooms where id = $1 for update",
        lockParams: [room.roomId],
        queryContains: ["finalize_assignment_room", "set_assignment_room_item_claims"],
        expectedRacers: 2,
      },
      () =>
        Promise.allSettled([
          prepared.send(),
          host.client.rpc("set_assignment_room_item_claims", {
            p_room_id: room.roomId,
            p_item_id: item.id,
            p_expected_item_revision: item.revision,
            p_claims: [{ participantId: room.hostParticipantId, ticks: 39_999 }],
          }),
        ]),
    );

    expect(race.contention.observed).toBe(true);
    const [finalize, correction] = race.result;
    if (correction.status === "rejected") throw correction.reason;
    const finalizeWon = finalize.status === "fulfilled";
    expect(correction.value.error === null).toBe(!finalizeWon);
    if (finalizeWon) {
      expect(correction.value.error?.message).toBe("room_closed");
      expect(await ledgerTrace(room.roomId)).toEqual({ expenses: 1, versions: 1, guests: 2, created: 1 });
      expect(nets(await expectActorsAgree([host], prepared.groupId))).toEqual(
        new Map([[ana.id, 72], ...guestIds(prepared.bindings).map((guestId): [string, number] => [guestId, -36])]),
      );
      return;
    }
    expect(finalize).toMatchObject({ status: "rejected", reason: { code: "room_incomplete" } });
    expect(await ledgerTrace(room.roomId)).toEqual({ expenses: 0, versions: 0, guests: 0, created: 0 });
    expect(await groupRows(prepared.groupId)).toBe(0);
  });

  it("keeps room ids out of strangers' expense ids while the room is open and closed", async () => {
    const [ana, carla] = await createTestUsers(2);
    const [host, stranger] = await Promise.all([ana, carla].map(createE2eeActor));
    const strangerGroup = await createKeyedGroup({ owner: carla, accepted: [] });
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: NEW_TARGET,
      header: HEADER,
      items: ITEMS,
    });
    async function expectReserved() {
      for (const ids of [
        { expenseId: room.roomId, clientId: crypto.randomUUID() },
        { expenseId: crypto.randomUUID(), clientId: room.roomId },
      ]) {
        const reuse = await stranger.prepareExpense({ ...lunchExpense(strangerGroup, [carla.id]), ...ids });
        await expect(reuse.send()).rejects.toMatchObject({ code: "invalid_argument" });
      }
      expect(await stranger.createExpense(lunchExpense(strangerGroup, [carla.id]))).toMatchObject({ versionNo: 1 });
    }

    await expectReserved();
    const joined = await room.join(stranger.client);
    await room.claim(0, [
      { participantId: room.hostParticipantId, ticks: 60_000 },
      { participantId: joined.participantId, ticks: 60_000 },
    ]);
    const closed = await room.close();
    await expectReserved();
    const { room: finalized } = await (
      await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS })
    ).send();
    expect(finalized.room.status).toBe("finalized");
    expect(await ledgerTrace(room.roomId)).toMatchObject({ expenses: 1, versions: 1 });
  });

  it("refuses the host reusing an open room id as an expense id", async () => {
    const [ana] = await createTestUsers(1);
    const host = await createE2eeActor(ana);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: NEW_TARGET,
      header: HEADER,
      items: ITEMS,
    });

    const reuse = await host.prepareExpense({ ...lunchExpense(groupId, [ana.id]), clientId: room.roomId });
    await expect(reuse.send()).rejects.toMatchObject({ code: "invalid_argument" });
    expect(await ledgerTrace(room.roomId)).toMatchObject({ expenses: 0 });
    expect(await host.createExpense(lunchExpense(groupId, [ana.id]))).toMatchObject({ versionNo: 1 });
  });

  it("leaves a new keyed group without an expense when its first expense reuses a room id", async () => {
    const [ana, carla] = await createTestUsers(2);
    const [host, owner] = await Promise.all([ana, carla].map(createE2eeActor));
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: NEW_TARGET,
      header: HEADER,
      items: ITEMS,
    });
    const groupId = await createKeyedGroup({ owner: carla, accepted: [] });
    const first = { ...lunchExpense(groupId, [carla.id]), clientId: room.roomId };

    await expect((await owner.prepareExpense(first)).send()).rejects.toMatchObject({ code: "invalid_argument" });
    expect(await groupRows(groupId)).toBe(1);
    expect((await expectActorsAgree([owner], groupId)).expenses).toEqual([]);
    expect(await ledgerTrace(room.roomId)).toMatchObject({ expenses: 0 });
    expect(await owner.createExpense({ ...first, clientId: crypto.randomUUID() })).toMatchObject({ versionNo: 1 });
  });

  it("keeps the signed room bill when the joiner leaves the group", async () => {
    const [ana, bruno, dave] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, member, stranger] = await Promise.all([ana, bruno, dave].map(createE2eeActor));
    const { room, closed } = await accountRoom(host, ana.name, stranger, { kind: "existing", groupId });
    const prepared = await host.prepareRoomFinalize({ view: closed, roomKey: room.roomKey, payers: HOST_PAYS });
    await prepared.send();

    expect((await stranger.client.rpc("leave_group", { p_group_id: groupId })).error).toBeNull();
    expect(await memberStatuses(groupId)).toEqual(
      new Map([
        [ana.id, "accepted"],
        [bruno.id, "accepted"],
      ]),
    );
    const projection = await expectActorsAgree([host, member], groupId);
    expect(projection.expenses).toEqual([
      expect.objectContaining({ expenseId: room.roomId, versionNo: 1, lifecycle: "active" }),
    ]);
    expect(nets(projection)).toEqual(
      new Map([
        [ana.id, 55],
        [dave.id, -55],
      ]),
    );

    expect(await host.rotate(groupId)).toBe(2);
    const title = "Conta da sala revisada";
    const retitle = await host.prepareRoomVersion({
      roomId: room.roomId,
      roomKey: room.roomKey,
      participantIndexes: prepared.participantIndexes,
      bill: { ...prepared.bill, title },
      write: {
        kind: "edit",
        input: {
          groupId,
          expenseId: room.roomId,
          expectedVersionNo: 1,
          header: { ...prepared.header, title },
          payload: prepared.payload,
        },
      },
    });
    expect(await retitle.send()).toMatchObject({ expenseId: room.roomId, versionNo: 2 });
    const edited = await expectActorsAgree([host, member], groupId);
    expect(edited.expenses).toEqual([
      expect.objectContaining({ expenseId: room.roomId, versionNo: 2, lifecycle: "active" }),
    ]);
    expect(nets(edited)).toEqual(
      new Map([
        [ana.id, 55],
        [dave.id, -55],
      ]),
    );
    expect((await host.history(room.roomId)).contents.get(2)?.title).toBe(title);
  });
});
