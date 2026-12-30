import { describe, expect, it } from "vitest";
import type { RoomLedgerCompletion, CreateRoomInput } from "@/rooms/domain/room";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea } from "@/shared/kernel/bytes";
import { openRoomBill } from "@/rooms/infrastructure/room-bill-format";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { createE2eeActor, createTestUsers, expectRpcError } from "@/test/integration-helpers";
import { decodeRoomLedgerCompletion } from "@/rooms/infrastructure/room-wire";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { anonymousVisitor, openActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";

const HEADER = {
  title: "Conta de conclusão",
  occurredOn: "2026-09-19",
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
  discountCents: 0,
};
const ITEMS: CreateRoomInput["items"] = [
  {
    description: "Pizza",
    quantityMilliunits: 1_000,
    unitPriceCents: 4_000,
    totalPriceCents: 4_000,
    splitMode: "per_unit",
  },
];

async function billIndexOf(roomKey: Uint8Array, completion: RoomLedgerCompletion, participantId: string) {
  const { participantIndexes } = await openRoomBill({
    roomId: completion.roomId,
    key: await importAeadKey(roomKey),
    versionNo: completion.versionNo,
    lifecycle: completion.lifecycle,
    ct: fromPgBytea(completion.billCt),
  });
  return participantIndexes.find(({ roomParticipantId }) => roomParticipantId === participantId)?.index;
}

/**
 * A finalized room whose anonymous guest joined before the account joiner,
 * so the guest's room ordinal (1) differs from its canonical bill index (2).
 */
async function finalizedGuestFirstRoom() {
  const [ana, bruno, carla] = await createTestUsers(3);
  const [host, joiner, claimer] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
  const anon = anonymousVisitor();
  const room = await openActorRoom(host, {
    hostName: ana.name,
    groupTarget: { kind: "new", name: HEADER.title },
    header: HEADER,
    items: ITEMS,
  });
  const guest = await room.join(anon, "Convidado");
  const account = await room.join(joiner.client);
  await room.claim(0, [
    { participantId: room.hostParticipantId, ticks: 60_000 },
    { participantId: guest.participantId, ticks: 30_000 },
    { participantId: account.participantId, ticks: 30_000 },
  ]);
  const prepared = await host.prepareRoomFinalize({
    view: await room.close(),
    roomKey: room.roomKey,
    payers: [{ participantIndex: 0, amountCents: 4_000 }],
  });
  const { ack, room: finalized } = await prepared.send();
  return { host, joiner, claimer, anon, room, guest, account, groupId: ack.groupId, finalized };
}

describe.skipIf(!isIntegrationTestReady)("encrypted assignment room completion", () => {
  it("returns each viewer's action and canonical bill index, and redeems an anonymous guest", async () => {
    const { host, joiner, claimer, anon, room, guest, account, groupId, finalized } = await finalizedGuestFirstRoom();
    const { roomId, roomKey } = room;

    const hosted = await host.roomLedgerCompletion({ roomId });
    expect(hosted).toMatchObject({
      roomId,
      versionNo: 1,
      lifecycle: "active",
      action: { kind: "view_expense", expenseId: roomId, groupId },
    });
    expect(await billIndexOf(roomKey, hosted, room.hostParticipantId)).toBe(0);

    const anonymous = actorRpcValue(
      await anon.rpc("get_assignment_room_ledger_completion", {
        p_room_id: roomId,
        p_member_token: guest.memberToken,
      }),
      decodeRoomLedgerCompletion,
    );
    expect(anonymous.action).toEqual({ kind: "sign_in" });
    expect(JSON.stringify(anonymous)).not.toContain(groupId);
    expect(await billIndexOf(roomKey, anonymous, guest.participantId)).toBe(2);
    expect(await billIndexOf(roomKey, anonymous, account.participantId)).toBe(1);

    expect((await claimer.roomLedgerCompletion({ roomId, memberToken: guest.memberToken })).action).toEqual({
      kind: "claim_guest",
    });
    expect(await claimer.redeemRoomLedgerGuest({ roomId, memberToken: guest.memberToken, roomKey })).toMatchObject({
      groupId,
      expenseId: roomId,
    });
    const claimedRoom = actorRpcValue(
      await anon.rpc("get_assignment_room", {
        p_room_id: roomId,
        p_member_token: guest.memberToken,
      }),
      decodeSealedRoomView,
    );
    expect(claimedRoom.room.revision).toBe(finalized.room.revision + 1);
    expect((await claimer.roomLedgerCompletion({ roomId, memberToken: guest.memberToken })).action).toEqual({
      kind: "view_expense",
      expenseId: roomId,
      groupId,
    });

    const projection = await expectActorsAgree([host, joiner, claimer], groupId);
    expect(new Map(projection.balances.map(({ participantId, netCents }) => [participantId, netCents]))).toEqual(
      new Map([
        [host.userId, 2_000],
        [joiner.userId, -1_000],
        [claimer.userId, -1_000],
      ]),
    );
  });

  it("opens the expense for a named account participant who entered", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const [host, invited] = await Promise.all([ana, bruno].map(createE2eeActor));
    const namedId = crypto.randomUUID();
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: { kind: "new", name: HEADER.title },
      header: HEADER,
      items: ITEMS,
      named: [{ id: namedId, displayName: bruno.name, userId: bruno.id }],
    });
    const joined = await room.join(invited.client, "ignorado");
    expect(joined.participantId).toBe(namedId);
    await room.claim(0, [{ participantId: room.hostParticipantId, ticks: 120_000 }]);
    const { ack } = await (
      await host.prepareRoomFinalize({
        view: await room.close(),
        roomKey: room.roomKey,
        payers: [{ participantIndex: 0, amountCents: 4_000 }],
      })
    ).send();

    const completion = await invited.roomLedgerCompletion({ roomId: room.roomId, memberToken: joined.memberToken });
    expect(completion.action).toEqual({ kind: "view_expense", expenseId: room.roomId, groupId: ack.groupId });
    expect(await billIndexOf(room.roomKey, completion, namedId)).toBe(1);
  });

  it("denies incomplete rooms, anonymous redemption and outsiders without a capability", async () => {
    const [ana, diego] = await createTestUsers(2);
    const [host, outsider] = await Promise.all([ana, diego].map(createE2eeActor));
    const anon = anonymousVisitor();
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: { kind: "new", name: HEADER.title },
      header: HEADER,
      items: ITEMS,
    });
    const guest = await room.join(anon, "Convidado");

    expect(
      await expectRpcError(host.client.rpc("get_assignment_room_ledger_completion", { p_room_id: room.roomId })),
    ).toBe("room_incomplete");
    expect(
      await expectRpcError(
        host.client.rpc("redeem_assignment_room_ledger_guest", {
          p_room_id: room.roomId,
          p_member_token: guest.memberToken,
        }),
      ),
    ).toBe("room_incomplete");
    expect(
      await expectRpcError(
        anon.rpc("redeem_assignment_room_ledger_guest", {
          p_room_id: room.roomId,
          p_member_token: guest.memberToken,
        }),
      ),
    ).toMatch(/permission denied/i);
    expect(room.snapshot().status).toBe("open");

    await room.claim(0, [{ participantId: room.hostParticipantId, ticks: 120_000 }]);
    await (
      await host.prepareRoomFinalize({
        view: await room.close(),
        roomKey: room.roomKey,
        payers: [{ participantIndex: 0, amountCents: 4_000 }],
      })
    ).send();
    expect(
      await expectRpcError(outsider.client.rpc("get_assignment_room_ledger_completion", { p_room_id: room.roomId })),
    ).toBe("not_a_member");
    expect(await expectRpcError(anon.rpc("get_assignment_room_ledger_completion", { p_room_id: room.roomId }))).toBe(
      "unauthenticated",
    );
    expect(await expectRpcError(outsider.client.rpc("get_assignment_room_key", { p_room_id: room.roomId }))).toBe(
      "not_a_member",
    );
  });

  it("denies a member token that matches no room participant", async () => {
    const { claimer, anon, room } = await finalizedGuestFirstRoom();
    const unknownToken = `armm1_${"Z".repeat(43)}`;
    expect(
      await expectRpcError(
        anon.rpc("get_assignment_room_ledger_completion", {
          p_room_id: room.roomId,
          p_member_token: unknownToken,
        }),
      ),
    ).toBe("invalid_token");
    expect(
      await expectRpcError(
        claimer.client.rpc("redeem_assignment_room_ledger_guest", {
          p_room_id: room.roomId,
          p_member_token: unknownToken,
        }),
      ),
    ).toBe("invalid_token");
  });
});
