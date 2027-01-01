import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import type { CreateRoomInput } from "@/rooms/domain/room";
import { createAcceptedGroupBySql, createKeyedGroup, payment, splitExpense } from "@/test/e2ee-actor-fixtures";
import { expectActorsAgree, netsOf } from "@/test/e2ee-actor-assertions";
import { hostPays, openActorRoom } from "@/test/e2ee-actor-room";
import { hex, rpcOk } from "@/test/e2ee-rpc-test-support";
import {
  anonymousVisitor,
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  queryRows,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { roomHeader, roomLine } from "@/test/room-domain-fixtures";
import { setupLedgerFactUsers, versionArgs, type AppendVersionResult } from "@/test/rpc-ledger-facts-test-support";
import { settlementArgs, type SettlementResult } from "@/test/rpc-ledger-settlement-test-support";

const RPC = "append_refunded_expense_version";

const ROOM_ITEM: CreateRoomInput["items"][number] = roomLine("Prato", 100);

function correction(settlementId: string) {
  return { p_settlement_id: settlementId, p_author_generation: 1, p_signature: hex(64), p_payment: null };
}

/** The version 1 of a bill that gives money back, whose client id is its own id. */
function refundArgs(groupId: string, authorId: string, guestId: string, input: { id?: string; epoch?: number } = {}) {
  const id = input.id ?? randomUUID();
  const args = versionArgs(groupId, {
    expenseId: id,
    clientId: id,
    participants: [authorId],
    guestIds: [guestId],
    epoch: input.epoch,
  });
  delete args.p_expected_version_no;
  delete args.p_receipt_digest;
  return args;
}

describe.skipIf(!isIntegrationTestReady)("a bill change that gives money back on another bill", () => {
  let alice: TestUser;
  let bruno: TestUser;
  let dora: TestUser;
  let aliceClient: SupabaseClient;

  beforeAll(async () => {
    ({ alice, bruno, dora, aliceClient } = await setupLedgerFactUsers());
  });

  /** Alice's bill with a guest who paid her, ready to be deleted with the rest given back. */
  async function guestPaidAlice(makeGroup = () => createAcceptedGroupBySql(alice, [bruno])) {
    const groupId = await makeGroup();
    const guestId = randomUUID();
    const created = versionArgs(groupId, { participants: [alice.id], guestIds: [guestId] });
    const bill = await rpcOk<AppendVersionResult>(aliceClient, "append_expense_version", created);
    const paid = await rpcOk<SettlementResult>(
      aliceClient,
      "append_settlement",
      settlementArgs(groupId, { fromKind: "guest", fromId: guestId, toUserId: alice.id }),
    );
    const deletion = versionArgs(groupId, {
      expenseId: bill.expenseId,
      versionNo: 2,
      expected: 1,
      lifecycle: "deleted",
      participants: [alice.id],
      guestIds: [guestId],
      prevHash: String(created.p_version_hash),
    });
    delete deletion.p_client_id;
    delete deletion.p_receipt_digest;
    const args = {
      p_version: deletion,
      p_corrections: [correction(paid.settlementId)],
      p_expected_last_seq: paid.ledgerVersion,
      p_refund_bill: refundArgs(groupId, alice.id, guestId),
    };
    return { groupId, guestId, bill, created, paid, args };
  }

  /** Every fact of the group, placed by how far it is from the last one the device saw. */
  async function stored(groupId: string, billId: string, lastSeq: number) {
    const rows = await queryRows<{ fact: string; place: number }>(
      `select case when expense_id = $2 then 'bill v' else 'refund v' end || version_no as fact,
              (seq - $3)::int as place
       from public.ledger_expense_versions where group_id = $1
       union all
       select 'payment', (seq - $3)::int from public.ledger_settlements where group_id = $1
       union all
       select 'void', (void_seq - $3)::int from public.ledger_settlements where group_id = $1 and void_seq is not null
       order by place`,
      [groupId, billId, lastSeq],
    );
    return rows.map(({ fact, place }) => [fact, place]);
  }

  const UNTOUCHED = [
    ["bill v1", -1],
    ["payment", 0],
  ];

  it("undoes the payment, writes the refund bill and then the bill", async () => {
    const { groupId, bill, paid, args } = await guestPaidAlice();

    const saved = await rpcOk<AppendVersionResult>(aliceClient, RPC, args);

    expect(saved).toMatchObject({ expenseId: bill.expenseId, versionNo: 2, ledgerVersion: paid.ledgerVersion + 3 });
    expect(await stored(groupId, bill.expenseId, paid.ledgerVersion)).toEqual([
      ...UNTOUCHED,
      ["void", 1],
      ["refund v1", 2],
      ["bill v2", 3],
    ]);
  });

  it("writes the refund bill and the bill when no payment needs correcting", async () => {
    const { groupId, bill, paid, args } = await guestPaidAlice();

    await rpcOk(aliceClient, RPC, { ...args, p_corrections: [] });

    expect(await stored(groupId, bill.expenseId, paid.ledgerVersion)).toEqual([
      ...UNTOUCHED,
      ["refund v1", 1],
      ["bill v2", 2],
    ]);
  });

  it("answers the same request again without writing a second refund bill", async () => {
    const { groupId, bill, paid, args } = await guestPaidAlice();
    const saved = await rpcOk<AppendVersionResult>(aliceClient, RPC, args);

    const again = await rpcOk<AppendVersionResult>(aliceClient, RPC, args);

    expect(again).toEqual({ ...saved, eventId: null });
    expect(await stored(groupId, bill.expenseId, paid.ledgerVersion)).toEqual([
      ...UNTOUCHED,
      ["void", 1],
      ["refund v1", 2],
      ["bill v2", 3],
    ]);
  });

  it("writes nothing once anything landed since the device checked", async () => {
    const { groupId, guestId, bill, paid, args } = await guestPaidAlice();
    await rpcOk(
      aliceClient,
      "append_settlement",
      settlementArgs(groupId, { fromKind: "guest", fromId: guestId, toUserId: alice.id }),
    );

    expect(await expectRpcError(aliceClient.rpc(RPC, args))).toBe("stale_version");
    expect(await expectRpcError(aliceClient.rpc(RPC, { ...args, p_corrections: [] }))).toBe("stale_version");
    expect(await stored(groupId, bill.expenseId, paid.ledgerVersion)).toEqual([...UNTOUCHED, ["payment", 1]]);
  });

  it("is not refused because the group was renamed since the device checked", async () => {
    const { groupId, paid, args } = await guestPaidAlice(() => createKeyedGroup({ owner: alice, accepted: [bruno] }));
    await rpcOk(aliceClient, "set_group_avatar", {
      p_group_id: groupId,
      p_expected_profile_revision: 1,
      p_profile_epoch: 1,
      p_profile_ct: hex(64),
    });

    const saved = await rpcOk<AppendVersionResult>(aliceClient, RPC, args);

    // The rename takes a ledger version of its own, before the three facts.
    expect(saved.ledgerVersion).toBe(paid.ledgerVersion + 4);
  });

  it("leaves the payment standing when the refund bill was sealed under another epoch", async () => {
    const { groupId, guestId, bill, paid, args } = await guestPaidAlice();
    const oldKeys = { ...args, p_refund_bill: refundArgs(groupId, alice.id, guestId, { epoch: 2 }) };

    expect(await expectRpcError(aliceClient.rpc(RPC, oldKeys))).toBe("stale_epoch");
    expect(await stored(groupId, bill.expenseId, paid.ledgerVersion)).toEqual(UNTOUCHED);
  });

  it("refuses a refund bill that is not a new version 1 of the same group", async () => {
    const { groupId, guestId, bill, created, paid, args } = await guestPaidAlice();
    const elsewhere = await createAcceptedGroupBySql(alice, [bruno]);
    const refund = args.p_refund_bill;
    const usedClientId = String(created.p_client_id);
    const refusals = [
      { ...args, p_refund_bill: { ...refund, p_group_id: elsewhere } },
      { ...args, p_refund_bill: { ...refund, p_version_no: 2 } },
      { ...args, p_refund_bill: { ...refund, p_client_id: randomUUID() } },
      { ...args, p_refund_bill: refundArgs(groupId, alice.id, guestId, { id: bill.expenseId }) },
      { ...args, p_refund_bill: refundArgs(groupId, alice.id, guestId, { id: usedClientId }) },
      { ...args, p_refund_bill: null },
      { ...args, p_refund_bill: "refund" },
      { ...args, p_corrections: {} },
      { ...args, p_expected_last_seq: null },
    ];

    for (const call of refusals) {
      expect(await expectRpcError(aliceClient.rpc(RPC, call))).toBe("invalid_argument");
      expect(await stored(groupId, bill.expenseId, paid.ledgerVersion)).toEqual(UNTOUCHED);
    }
  });

  it("is only for members, before and after it landed", async () => {
    const { groupId, bill, paid, args } = await guestPaidAlice();
    const doraClient: SupabaseClient = authenticateAs(dora);
    expect(await expectRpcError(doraClient.rpc(RPC, args))).toBe("not_a_member");
    expect(await expectRpcError(doraClient.rpc(RPC, { ...args, p_corrections: [] }))).toBe("not_a_member");
    expect(await stored(groupId, bill.expenseId, paid.ledgerVersion)).toEqual(UNTOUCHED);

    await rpcOk(aliceClient, RPC, args);

    expect(await expectRpcError(doraClient.rpc(RPC, args))).toBe("not_a_member");
  });

  it("is denied to somebody who is not signed in", async () => {
    const { args } = await guestPaidAlice();

    const anon: SupabaseClient = anonymousVisitor();

    expect((await anon.rpc(RPC, args)).error?.message).toMatch(/permission denied/i);
  });

  it("does not answer a refund for a bill version that was saved without it", async () => {
    const { groupId, bill, paid, args } = await guestPaidAlice();
    await rpcOk(aliceClient, "append_expense_version", args.p_version);

    expect(await expectRpcError(aliceClient.rpc(RPC, args))).toBe("stale_version");
    expect(await expectRpcError(aliceClient.rpc(RPC, { ...args, p_corrections: [] }))).toBe("stale_version");
    expect(await stored(groupId, bill.expenseId, paid.ledgerVersion)).toEqual([...UNTOUCHED, ["bill v2", 1]]);
  });

  it("does not answer another refund bill or other corrections than the ones written", async () => {
    const { groupId, guestId, bill, paid, args } = await guestPaidAlice();
    await rpcOk(aliceClient, RPC, args);
    const id = String(args.p_refund_bill.p_expense_id);
    const others = [
      { ...args, p_refund_bill: refundArgs(groupId, alice.id, guestId) },
      { ...args, p_refund_bill: refundArgs(groupId, alice.id, guestId, { id }) },
      { ...args, p_corrections: [correction(paid.settlementId)] },
    ];

    for (const call of others) {
      expect(await expectRpcError(aliceClient.rpc(RPC, call))).toBe("stale_version");
    }
    expect(await stored(groupId, bill.expenseId, paid.ledgerVersion)).toEqual([
      ...UNTOUCHED,
      ["void", 1],
      ["refund v1", 2],
      ["bill v2", 3],
    ]);
  });

  /** A recorded room bill with its host, another member and a guest. */
  async function recordedRoom() {
    const [ana, caio] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [caio] });
    const [host, member] = await Promise.all([ana, caio].map(createE2eeActor));
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: { kind: "existing", groupId },
      header: roomHeader("Prato compartilhado"),
      items: [ROOM_ITEM],
      named: [{ id: randomUUID(), displayName: caio.name, userId: caio.id }],
    });
    const seated = await room.join(member.client, caio.name);
    const guest = await room.join(anonymousVisitor(), "Convidada");
    await room.claim(
      0,
      [room.hostParticipantId, seated.participantId, guest.participantId].map((participantId) => ({
        participantId,
        ticks: 40_000,
      })),
    );
    const prepared = await host.prepareRoomFinalize(hostPays(room, await room.close(), 100));
    await prepared.send();
    const [guestId] = prepared.money.participants.flatMap((p) => (p.kind === "guest" ? [p.guestId] : []));

    /** The request with which `actor` deletes the room bill and gives the guest their part back. */
    async function deletionBy(actor: typeof host) {
      const deletion = await actor.prepareDeletion({ groupId, expenseId: room.roomId });
      const id = randomUUID();
      const refund = await actor.prepareExpense({
        ...splitExpense(groupId, [actor.userId, { guestId, displayName: "Convidada" }], [0, 33]),
        expenseId: id,
        clientId: id,
      });
      const { lastSeq } = await actor.sync(groupId);
      return {
        p_version: deletion.args,
        p_corrections: [],
        p_expected_last_seq: lastSeq,
        p_refund_bill: refund.args,
        p_room_id: room.roomId,
        p_room_bill_ct: hex(128),
      };
    }

    async function written() {
      const [row] = await queryRows<{ revision: number; versions: number }>(
        `select r.revision::int as revision,
                (select count(*)::int from public.ledger_expense_versions where group_id = $2) as versions
         from public.assignment_rooms r where r.id = $1`,
        [room.roomId, groupId],
      );
      return row;
    }

    return { host, member, roomBill: () => deletionBy(host), memberBill: () => deletionBy(member), written };
  }

  it("changes a room bill for its host and moves the room on", async () => {
    const { host, roomBill, written } = await recordedRoom();
    const args = await roomBill();
    const before = await written();

    await rpcOk(host.client, RPC, args);

    expect(await written()).toEqual({ revision: before.revision + 1, versions: 3 });
  });

  it("writes nothing when another member changes the room bill", async () => {
    const { member, memberBill, written } = await recordedRoom();
    const args = await memberBill();
    const before = await written();

    expect(await expectRpcError(member.client.rpc(RPC, args))).toBe("room_host_required");
    expect(await written()).toEqual(before);
    expect(before.versions).toBe(1);
  });

  it("leaves all three people at zero when a bill the guest paid twice over is deleted", async () => {
    const [ana, bia] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bia] });
    const [anaActor, biaActor] = await Promise.all([ana, bia].map(createE2eeActor));
    const actors = [anaActor, biaActor];
    const guestId = randomUUID();
    const joao = { guestId, displayName: "João" };
    const people = [ana.id, bia.id, guestId];
    const netsAfter = async () => {
      const nets = netsOf(await expectActorsAgree(actors, groupId));
      return people.map((id) => nets.get(id) ?? 0);
    };
    const churrasco = splitExpense(groupId, [ana.id, joao], [0, 8000]);
    await anaActor.createExpense(churrasco);
    await biaActor.createExpense(splitExpense(groupId, [bia.id, joao], [0, 2000]));
    await biaActor.createExpense(splitExpense(groupId, [bia.id, ana.id], [0, 3000]));
    expect(await netsAfter()).toEqual([5000, 5000, -10000]);
    const toAna = payment({ groupId, fromKind: "guest", fromId: guestId, toUserId: ana.id, amountCents: 5000 });
    await anaActor.recordSettlement(toAna);
    await biaActor.recordSettlement(
      payment({ groupId, fromKind: "guest", fromId: guestId, toUserId: bia.id, amountCents: 5000 }),
    );
    expect(await netsAfter()).toEqual([0, 0, 0]);

    const deletion = await anaActor.prepareDeletion({ groupId, expenseId: churrasco.expenseId });
    const voided = await anaActor.prepareVoid({ groupId, settlementId: toAna.settlementId });
    const refundId = randomUUID();
    const refund = await anaActor.prepareExpense({
      ...splitExpense(groupId, [ana.id, joao], [0, 3000]),
      expenseId: refundId,
      clientId: refundId,
    });
    const { lastSeq } = await anaActor.sync(groupId);
    await rpcOk(anaActor.client, RPC, {
      p_version: deletion.args,
      p_corrections: [{ ...voided.args, p_payment: null }],
      p_expected_last_seq: lastSeq,
      p_refund_bill: refund.args,
    });

    expect(await netsAfter()).toEqual([0, 0, 0]);
    const { expenses, settlements } = await expectActorsAgree(actors, groupId);
    const lifecycles = new Map(expenses.map(({ expenseId, lifecycle }) => [expenseId, lifecycle]));
    expect([lifecycles.get(churrasco.expenseId), lifecycles.get(refundId)]).toEqual(["deleted", "active"]);
    expect(settlements.find(({ id }) => id === toAna.settlementId)?.voided).toBe(true);
  });
});
