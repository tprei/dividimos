import { describe, expect, it } from "vitest";
import type { RoomCompletionAction } from "@/rooms/domain/room";
import { decodeRoomLedgerCompletion } from "@/rooms/infrastructure/room-wire";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, splitExpense } from "@/test/e2ee-actor-fixtures";
import { anonymousVisitor, closedActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { createE2eeActor, createTestUsers, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

/** The group has João on a bill of 50. He comes into a room without an account, and the host may tie him to that João. */
async function roomWithJoao({ tied, strangerIsMember = false }: { tied: boolean; strangerIsMember?: boolean }) {
  const [hostUser, joaoUser, strangerUser] = await createTestUsers(3);
  const groupId = await createKeyedGroup({ owner: hostUser, accepted: strangerIsMember ? [strangerUser] : [] });
  const [host, phone, stranger] = await Promise.all([hostUser, joaoUser, strangerUser].map(createE2eeActor));
  const joao = { guestId: crypto.randomUUID(), displayName: "João" };
  await host.createExpense(splitExpense(groupId, [host.userId, joao], [5_000, 5_000]));
  const { roomId, roomKey, memberTokens, view } = await closedActorRoom(host, {
    hostName: hostUser.name,
    groupTarget: { kind: "existing", groupId },
    accounts: [],
    guests: ["João"],
    anon: anonymousVisitor(),
  });
  const seat = view.room.participants.find(({ isGuest }) => isGuest)?.id ?? "";
  const inGroup = { id: joao.guestId, displayName: joao.displayName };
  const prepared = await host.prepareRoomFinalize({
    view,
    roomKey,
    payers: [{ participantIndex: 0, amountCents: 6_000 }],
    groupGuests: { groupGuests: [inGroup], known: new Map(tied ? [[seat, inGroup]] : []) },
  });
  await prepared.send();
  const guestId = prepared.bindings.find(({ roomParticipantId }) => roomParticipantId === seat)?.participantId ?? "";
  const claim = { roomId, memberToken: memberTokens[0], roomKey };
  return { host, phone, stranger, groupId, joao, guestId, prepared, claim };
}

type RoomWithJoao = Awaited<ReturnType<typeof roomWithJoao>>;

/** The host takes everybody else off the room's bill. */
async function leaveOnlyTheHost({ host, groupId, prepared, claim }: RoomWithJoao) {
  const hostIndex = prepared.payload.participants.findIndex(({ kind }) => kind === "user");
  const alone = { shares: [6_000], itemAssignments: null, payers: [{ participantIndex: 0, amountCents: 6_000 }] };
  const edit = await host.prepareRoomVersion({
    roomId: claim.roomId,
    roomKey: claim.roomKey,
    participantIndexes: [{ ...prepared.participantIndexes[hostIndex], index: 0 }],
    bill: {
      ...prepared.bill,
      ...alone,
      participants: [{ ...prepared.bill.participants[hostIndex], participantIndex: 0 }],
    },
    write: {
      kind: "edit",
      input: {
        groupId,
        expenseId: claim.roomId,
        expectedVersionNo: 1,
        header: prepared.header,
        payload: { ...prepared.payload, ...alone, participants: [prepared.payload.participants[hostIndex]] },
      },
    },
  });
  await edit.send();
}

const netsOf = async (people: readonly E2eeActor[], groupId: string) =>
  new Map(
    (await expectActorsAgree(people, groupId)).balances.map(({ participantId, netCents }) => [participantId, netCents]),
  );

/** What the phone may do with their part, before and after signing in. */
async function offeredTo(phone: E2eeActor, { roomId, memberToken }: { roomId: string; memberToken: string }) {
  const signedOut = actorRpcValue(
    await anonymousVisitor().rpc("get_assignment_room_ledger_completion", {
      p_room_id: roomId,
      p_member_token: memberToken,
    }),
    decodeRoomLedgerCompletion,
  );
  const { action } = await phone.roomLedgerCompletion({ roomId, memberToken });
  return [signedOut.action.kind, action.kind] satisfies RoomCompletionAction["kind"][];
}

describe.skipIf(!isIntegrationTestReady)("claiming from the phone that was in the room", () => {
  it("claims the guest the room created, with the bills they came into later", async () => {
    const { host, phone, groupId, joao, guestId, claim } = await roomWithJoao({ tied: false });
    expect(await offeredTo(phone, claim)).toEqual(["sign_in", "claim_guest"]);
    await host.createExpense(splitExpense(groupId, [host.userId, { guestId, displayName: "João 2" }], [1_000, 1_000]));
    expect(await offeredTo(phone, claim)).toEqual(["sign_in", "claim_guest"]);

    await phone.redeemRoomLedgerGuest(claim);

    expect(await netsOf([host, phone], groupId)).toEqual(
      new Map([
        [host.userId, 9_000],
        [phone.userId, -4_000],
        [joao.guestId, -5_000],
      ]),
    );
  });

  it("still claims the guest the room created after they leave its bill, while another bill lists them", async () => {
    const room = await roomWithJoao({ tied: false });
    const { host, phone, groupId, joao, guestId, claim } = room;
    const later = splitExpense(groupId, [host.userId, { guestId, displayName: "João 2" }], [1_000, 1_000]);
    await host.createExpense(later);
    await leaveOnlyTheHost(room);
    expect(await offeredTo(phone, claim)).toEqual(["sign_in", "claim_guest"]);

    expect(await phone.redeemRoomLedgerGuest(claim)).toMatchObject({ groupId, expenseId: later.expenseId });

    expect(await netsOf([host, phone], groupId)).toEqual(
      new Map([
        [host.userId, 6_000],
        [phone.userId, -1_000],
        [joao.guestId, -5_000],
      ]),
    );
  });

  it("offers nothing once no bill lists the guest", async () => {
    const room = await roomWithJoao({ tied: false });
    await leaveOnlyTheHost(room);
    expect(await offeredTo(room.phone, room.claim)).toEqual(["unavailable", "unavailable"]);
    await expect(room.phone.redeemRoomLedgerGuest(room.claim)).rejects.toMatchObject({ code: "invalid_token" });
  });

  it("offers nothing to somebody who is on a later bill with the guest by account", async () => {
    const { host, stranger, groupId, guestId, claim } = await roomWithJoao({ tied: false, strangerIsMember: true });
    expect(await offeredTo(stranger, claim)).toEqual(["sign_in", "claim_guest"]);
    const guest = { guestId, displayName: "João 2" };
    await host.createExpense(splitExpense(groupId, [host.userId, stranger.userId, guest], [1_000, 1_000, 1_000]));
    expect(await offeredTo(stranger, claim)).toEqual(["sign_in", "unavailable"]);
    await expect(stranger.redeemRoomLedgerGuest(claim)).rejects.toMatchObject({ code: "already_participant" });
  });

  it("refuses the phone of somebody tied to a guest from before the room, whose own link still takes every bill once", async () => {
    const { host, phone, stranger, groupId, joao, guestId, claim } = await roomWithJoao({ tied: true });
    expect(guestId).toBe(joao.guestId);
    expect(await offeredTo(phone, claim)).toEqual(["unavailable", "unavailable"]);

    const direct = await phone.client.rpc("redeem_assignment_room_ledger_guest", {
      p_room_id: claim.roomId,
      p_member_token: claim.memberToken,
    });
    expect(direct.data).toBeNull();
    expect(direct.error?.message).toBe("invalid_operation");
    await expect(phone.redeemRoomLedgerGuest(claim)).rejects.toMatchObject({ code: "invalid_operation" });
    const { rows } = await withPg((pg) =>
      pg.query(
        `SELECT g.claimed_by, EXISTS (
           SELECT 1 FROM public.group_members m WHERE m.group_id = g.group_id AND m.user_id = $2
         ) AS is_member, EXISTS (
           SELECT 1 FROM public.group_events e WHERE e.group_id = g.group_id AND e.kind = 'guest_claimed'
         ) AS has_claim
         FROM public.ledger_guests g WHERE g.id = $1`,
        [joao.guestId, phone.userId],
      ),
    );
    expect(rows).toEqual([{ claimed_by: null, is_member: false, has_claim: false }]);

    const link = await (
      await prepareActorClaim(host, {
        groupId,
        guestId: joao.guestId,
        versionNo: 1,
        epoch: 1,
        preview: { displayName: "João", expenseTitle: "Almoço", shareCents: 5_000 },
      })
    ).send();
    await phone.claimGuest(link);
    expect(await netsOf([host, phone], groupId)).toEqual(
      new Map([
        [host.userId, 8_000],
        [phone.userId, -8_000],
      ]),
    );
    await expect(stranger.claimGuest(link)).rejects.toMatchObject({ code: "already_claimed" });
    expect((await phone.roomLedgerCompletion(claim)).action).toMatchObject({ kind: "view_expense", groupId });
    await expect(phone.redeemRoomLedgerGuest(claim)).rejects.toMatchObject({ code: "invalid_operation" });
  });
});
