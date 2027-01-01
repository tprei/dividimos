import { describe, expect, it } from "vitest";
import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea } from "@/shared/kernel/bytes";
import { openRoomBill } from "@/rooms/infrastructure/room-bill-format";
import { decodeRoomLedgerCompletion } from "@/rooms/infrastructure/room-wire";
import { decodeLedgerExpenseContext } from "@/ledger/infrastructure/ledger-wire";
import { guestsOf } from "@/ledger/domain/ledger-views";
import type { CreateRoomInput } from "@/rooms/domain/room";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  equalSplitPayload,
  expectRpcError,
  withPg,
} from "@/test/integration-helpers";
import type { RoomVersionInput } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { anonymousVisitor, openActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";

const LEDGER_HEADER = {
  title: "Prato compartilhado",
  occurredOn: "2026-09-19",
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
  discountCents: 0,
};
const LEDGER_ITEM: CreateRoomInput["items"][number] = {
  description: "Prato",
  quantityMilliunits: 1_000,
  unitPriceCents: 100,
  totalPriceCents: 100,
  splitMode: "per_unit",
};

async function finalizedLedgerRoom() {
  const [ana, bruno] = await createTestUsers(2);
  const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
  const [host, member] = await Promise.all([ana, bruno].map(createE2eeActor));
  const anon = anonymousVisitor();
  const room = await openActorRoom(host, {
    hostName: ana.name,
    groupTarget: { kind: "existing", groupId },
    header: LEDGER_HEADER,
    items: [LEDGER_ITEM],
    named: [{ id: crypto.randomUUID(), displayName: bruno.name, userId: bruno.id }],
  });
  const seated = await room.join(member.client, bruno.name);
  const guest = await room.join(anon, "Convidada");
  await room.claim(
    0,
    [room.hostParticipantId, seated.participantId, guest.participantId].map((participantId) => ({
      participantId,
      ticks: 40_000,
    })),
  );
  const prepared = await host.prepareRoomFinalize({
    view: await room.close(),
    roomKey: room.roomKey,
    payers: [{ participantIndex: 0, amountCents: 100 }],
  });
  await prepared.send();
  async function guestBill() {
    const completion = actorRpcValue(
      await anon.rpc("get_assignment_room_ledger_completion", {
        p_room_id: room.roomId,
        p_member_token: guest.memberToken,
      }),
      decodeRoomLedgerCompletion,
    );
    const { bill } = await openRoomBill({
      roomId: room.roomId,
      key: await importAeadKey(room.roomKey),
      versionNo: completion.versionNo,
      lifecycle: completion.lifecycle,
      ct: fromPgBytea(completion.billCt),
    });
    return { completion, bill };
  }
  function roomEdit(
    expectedVersionNo: number,
    split: Pick<ExpensePayload, "shares" | "itemAssignments">,
    header: ExpenseHeader = prepared.header,
  ): RoomVersionInput {
    return {
      roomId: room.roomId,
      roomKey: room.roomKey,
      participantIndexes: prepared.participantIndexes,
      bill: { ...prepared.bill, ...split },
      write: {
        kind: "edit",
        input: {
          groupId,
          expenseId: room.roomId,
          expectedVersionNo,
          header,
          payload: { ...prepared.payload, ...split },
        },
      },
    };
  }
  return { host, member, groupId, room, prepared, guestBill, roomEdit };
}

const EDITED_ASSIGNMENTS = [
  { itemIndex: 0, participantIndex: 0, amountCents: 40 },
  { itemIndex: 0, participantIndex: 1, amountCents: 30 },
  { itemIndex: 0, participantIndex: 2, amountCents: 30 },
];

describe.skipIf(!isIntegrationTestReady)("encrypted recorded assignment room expense access", () => {
  it("locates the room expense once and projects the host's current edit to room guests", async () => {
    const { host, groupId, room, prepared, guestBill, roomEdit } = await finalizedLedgerRoom();
    expect(
      actorRpcValue(
        await host.client.rpc("get_ledger_expense_context", { p_expense_id: room.roomId }),
        decodeLedgerExpenseContext,
      ),
    ).toEqual({ groupId, assignmentRoom: { id: room.roomId, hostUserId: host.userId }, claimLinks: [] });
    const [outsider] = await createTestUsers(1);
    expect(
      await expectRpcError(authenticateAs(outsider).rpc("get_ledger_expense_context", { p_expense_id: room.roomId })),
    ).toBe("not_a_member");
    expect(prepared.money.shares).toEqual([34, 33, 33]);

    await (
      await host.prepareRoomVersion(
        roomEdit(
          1,
          { shares: [40, 30, 30], itemAssignments: EDITED_ASSIGNMENTS },
          { ...prepared.header, title: "Prato editado" },
        ),
      )
    ).send();
    const edited = await guestBill();
    expect(edited.completion).toMatchObject({ versionNo: 2, lifecycle: "active", action: { kind: "sign_in" } });
    expect(edited.bill).toMatchObject({
      status: "active",
      versionNo: 2,
      shares: [40, 30, 30],
      itemAssignments: EDITED_ASSIGNMENTS,
    });
    expect((await host.history(room.roomId)).contents.get(2)?.title).toBe("Prato editado");
    expect(JSON.stringify(edited.completion)).not.toContain(groupId);

    await (await host.prepareRoomVersion(roomEdit(2, { shares: [40, 30, 30], itemAssignments: null }))).send();
    expect((await guestBill()).bill).toMatchObject({ versionNo: 3, itemAssignments: null, shares: [40, 30, 30] });
  });

  it("reserves room expense versions for the host and serves the redacted deleted bill", async () => {
    const { host, member, groupId, room, prepared, guestBill, roomEdit } = await finalizedLedgerRoom();
    const hostEdit = await host.prepareRoomVersion(
      roomEdit(1, { shares: [40, 30, 30], itemAssignments: EDITED_ASSIGNMENTS }),
    );
    expect(
      await expectRpcError(
        member.client.rpc("append_room_expense_version", {
          p_room_id: room.roomId,
          p_version: hostEdit.args,
          p_room_bill_ct: "\\xab",
        }),
      ),
    ).toBe("room_host_required");
    const memberEdit = await member.prepareEdit({
      groupId,
      expenseId: room.roomId,
      expectedVersionNo: 1,
      header: prepared.header,
      payload: prepared.payload,
    });
    expect(await expectRpcError(member.client.rpc("append_expense_version", memberEdit.args))).toBe("invalid_argument");
    const memberDelete = await member.prepareDeletion({ groupId, expenseId: room.roomId });
    expect(await expectRpcError(member.client.rpc("append_expense_version", memberDelete.args))).toBe(
      "invalid_argument",
    );
    const flattened = roomEdit(1, { shares: [34, 33, 33], itemAssignments: null });
    await expect(
      host.prepareRoomVersion({
        ...flattened,
        write: {
          kind: "edit",
          input: {
            groupId,
            expenseId: room.roomId,
            expectedVersionNo: 1,
            header: { ...prepared.header, expenseType: "single_amount" },
            payload: { ...prepared.payload, items: [], itemAssignments: null },
          },
        },
      }),
    ).rejects.toMatchObject({ code: "invalid_payload" });

    const roomBill = { roomId: room.roomId, roomKey: room.roomKey };
    const deletion = await host.prepareRoomVersion({
      ...roomBill,
      participantIndexes: [],
      bill: {
        ...prepared.bill,
        items: [],
        itemAssignments: null,
        participants: [],
        shares: [],
        payers: [],
        totalCents: 0,
      },
      write: { kind: "lifecycle", lifecycle: "deleted", input: { groupId, expenseId: room.roomId } },
    });
    expect(
      await expectRpcError(
        member.client.rpc("append_room_expense_version", {
          p_room_id: room.roomId,
          p_version: deletion.args,
          p_room_bill_ct: "\\xab",
        }),
      ),
    ).toBe("room_host_required");
    await deletion.send();
    expect((await guestBill()).bill).toMatchObject({
      status: "deleted",
      versionNo: 2,
      items: [],
      participants: [],
      shares: [],
      payers: [],
      totalCents: 0,
    });

    const restore = await host.prepareRoomVersion({
      ...roomBill,
      participantIndexes: prepared.participantIndexes,
      bill: prepared.bill,
      write: { kind: "lifecycle", lifecycle: "active", input: { groupId, expenseId: room.roomId } },
    });
    expect(
      await expectRpcError(
        member.client.rpc("append_room_expense_version", {
          p_room_id: room.roomId,
          p_version: restore.args,
          p_room_bill_ct: "\\xab",
        }),
      ),
    ).toBe("room_host_required");
    await restore.send();
    expect((await guestBill()).bill).toMatchObject({ status: "active", versionNo: 3, shares: [34, 33, 33] });
    expect((await expectActorsAgree([host, member], groupId)).expenses).toEqual([
      expect.objectContaining({ expenseId: room.roomId, versionNo: 3, lifecycle: "active" }),
    ]);
  });

  it("corrects a guest's payment and changes the room's bill in one write, only for its host", async () => {
    const { host, member, groupId, room, roomEdit } = await finalizedLedgerRoom();
    const guest = guestsOf(await host.sync(groupId))[0];
    const settlementId = crypto.randomUUID();
    const paid = await host.recordSettlement({
      groupId,
      settlementId,
      operationId: settlementId,
      fromKind: "guest",
      fromId: guest.id,
      toUserId: host.userId,
      amountCents: 33,
      allowOverpay: false,
    });
    const edit = await host.prepareRoomVersion(
      roomEdit(1, { shares: [40, 30, 30], itemAssignments: EDITED_ASSIGNMENTS }),
    );
    const args = {
      p_room_id: room.roomId,
      p_version: edit.args,
      p_room_bill_ct: "\\xab",
      p_expected_last_seq: paid.ledgerVersion,
      p_corrections: [
        {
          p_settlement_id: settlementId,
          p_author_generation: 1,
          p_signature: `\\x${"ab".repeat(64)}`,
          p_payment: null,
        },
      ],
    };
    const undone = () =>
      withPg(async (db) => {
        const { rows } = await db.query<{ undone: boolean }>(
          "select void_seq is not null as undone from public.ledger_settlements where id = $1",
          [settlementId],
        );
        return rows[0].undone;
      });

    const send = (client: typeof host.client, change = {}) =>
      client.rpc("append_corrected_expense_version", { ...args, ...change });
    expect(await expectRpcError(send(member.client))).toBe("settlement_not_found");
    expect(await expectRpcError(send(host.client, { p_room_id: crypto.randomUUID() }))).toBe("room_host_required");
    expect(await undone()).toBe(false);

    expect((await send(host.client)).error).toBeNull();
    expect(await undone()).toBe(true);
    expect(await host.roomLedgerCompletion({ roomId: room.roomId })).toMatchObject({ versionNo: 2, billCt: "\\xab" });
  });

  it("keeps ordinary expense party edits unchanged", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, member] = await Promise.all([ana, bruno].map(createE2eeActor));
    const common = lunchExpense(groupId, [ana.id, bruno.id]);
    const header = { ...common.header, title: "Despesa comum", totalCents: 100 };
    const payload = equalSplitPayload([ana.id, bruno.id], 100);
    await host.createExpense({ ...common, header, payload });

    const ack = await member.editExpense({
      groupId,
      expenseId: common.expenseId,
      expectedVersionNo: 1,
      header: { ...header, title: "Despesa comum corrigida" },
      payload: { ...payload, shares: [40, 60] },
    });
    expect(ack.versionNo).toBe(2);
    const { balances } = await expectActorsAgree([host, member], groupId);
    expect(balances).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: ana.id, netCents: 60 },
        { kind: "user", participantId: bruno.id, netCents: -60 },
      ]),
    );
  });
});
