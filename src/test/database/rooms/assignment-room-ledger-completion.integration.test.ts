import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea } from "@/shared/kernel/bytes";
import { openRoomBill } from "@/rooms/infrastructure/room-bill-format";
import { decodeRoomLedgerCompletion } from "@/rooms/infrastructure/room-wire";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { closedActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { createE2eeActor, createTestUsers, expectRpcError, requireGroupRotation } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";

function anonClient(): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("the anon client needs the Supabase URL and anon key");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function finalizedRoom() {
  const [ana, bruno, carla, diego] = await createTestUsers(4);
  const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
  const [host, member, claimant, stranger] = await Promise.all([ana, bruno, carla, diego].map(createE2eeActor));
  const room = await closedActorRoom(host, {
    hostName: ana.name,
    groupTarget: { kind: "existing", groupId },
    accounts: [member],
    guests: ["Dani"],
    anon: anonClient(),
  });
  const prepared = await host.prepareRoomFinalize({
    view: room.view,
    roomKey: room.roomKey,
    payers: [{ participantIndex: 0, amountCents: 6_000 }],
  });
  await prepared.send();
  const [memberToken, guestToken] = room.memberTokens;
  return { host, member, claimant, stranger, groupId, room, prepared, memberToken, guestToken };
}

describe.skipIf(!isIntegrationTestReady)("encrypted room completion and guest redemption", () => {
  it("serves the current bill capsule and gates account actions on the viewer's identity", async () => {
    const { host, member, claimant, groupId, room, prepared, memberToken, guestToken } = await finalizedRoom();
    const anon = anonClient();
    const roomId = room.roomId;

    const hosted = await host.roomLedgerCompletion({ roomId });
    expect(hosted).toMatchObject({
      roomId,
      versionNo: 1,
      lifecycle: "active",
      action: { kind: "view_expense", groupId, expenseId: roomId },
    });
    expect(
      await openRoomBill({
        roomId,
        key: await importAeadKey(room.roomKey),
        versionNo: 1,
        lifecycle: "active",
        ct: fromPgBytea(hosted.billCt),
      }),
    ).toEqual({ bill: prepared.bill, participantIndexes: prepared.participantIndexes });

    for (const token of [guestToken, memberToken]) {
      const anonymous = actorRpcValue(
        await anon.rpc("get_assignment_room_ledger_completion", {
          p_room_id: roomId,
          p_member_token: token,
        }),
        decodeRoomLedgerCompletion,
      );
      expect(anonymous.action).toEqual({ kind: "sign_in" });
    }
    expect((await member.roomLedgerCompletion({ roomId, memberToken })).action).toMatchObject({
      kind: "view_expense",
      groupId,
    });
    expect((await claimant.roomLedgerCompletion({ roomId, memberToken: guestToken })).action).toEqual({
      kind: "claim_guest",
    });
    expect((await claimant.roomLedgerCompletion({ roomId, memberToken })).action).toEqual({ kind: "unavailable" });

    expect(await expectRpcError(anon.rpc("get_assignment_room_ledger_completion", { p_room_id: roomId }))).toBe(
      "unauthenticated",
    );
    expect(
      await expectRpcError(claimant.client.rpc("get_assignment_room_ledger_completion", { p_room_id: roomId })),
    ).toBe("not_a_member");
    expect(
      await expectRpcError(
        anon.rpc("get_assignment_room_ledger_completion", {
          p_room_id: roomId,
          p_member_token: `armm1_${"x".repeat(43)}`,
        }),
      ),
    ).toBe("invalid_token");
  });

  it("redeems a guest through the room, adopts the sealed keyring and shares one capability", async () => {
    const { host, member, claimant, stranger, groupId, room, memberToken, guestToken } = await finalizedRoom();
    const redeem = { roomId: room.roomId, memberToken: guestToken, roomKey: room.roomKey };

    expect(
      await expectRpcError(
        anonClient().rpc("redeem_assignment_room_ledger_guest", {
          p_room_id: room.roomId,
          p_member_token: guestToken,
        }),
      ),
    ).toMatch(/permission denied/i);
    await expect(stranger.redeemRoomLedgerGuest({ ...redeem, memberToken })).rejects.toMatchObject({
      code: "invalid_operation",
    });

    expect(await claimant.redeemRoomLedgerGuest(redeem)).toMatchObject({ groupId, expenseId: room.roomId });
    const projection = await expectActorsAgree([host, member, claimant], groupId);
    expect(new Map(projection.balances.map(({ participantId, netCents }) => [participantId, netCents]))).toEqual(
      new Map([
        [host.userId, 4_000],
        [member.userId, -2_000],
        [claimant.userId, -2_000],
      ]),
    );
    expect(
      (await claimant.roomLedgerCompletion({ roomId: room.roomId, memberToken: guestToken })).action,
    ).toMatchObject({ kind: "view_expense", groupId });

    expect(await claimant.redeemRoomLedgerGuest(redeem)).toMatchObject({ groupId, expenseId: room.roomId });
    await expect(stranger.redeemRoomLedgerGuest(redeem)).rejects.toMatchObject({ code: "already_claimed" });
    await expectActorsAgree([host, member, claimant], groupId);
  });

  it("returns no keyring after a rotation and leaves the claimer to a member's re-share", async () => {
    const { host, member, claimant, groupId, room, guestToken } = await finalizedRoom();
    await requireGroupRotation(groupId);
    await host.rotate(groupId);

    expect(
      await claimant.redeemRoomLedgerGuest({ roomId: room.roomId, memberToken: guestToken, roomKey: room.roomKey }),
    ).toMatchObject({ groupId });
    await host.releaseReshare(groupId, claimant);
    await expectActorsAgree([host, member, claimant], groupId);
  });

  it("serves the deleted projection after a room deletion and refuses the claim", async () => {
    const { host, claimant, groupId, room, prepared, guestToken } = await finalizedRoom();
    await (
      await host.prepareRoomVersion({
        roomId: room.roomId,
        roomKey: room.roomKey,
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
      })
    ).send();

    const completion = await claimant.roomLedgerCompletion({ roomId: room.roomId, memberToken: guestToken });
    expect(completion).toMatchObject({ versionNo: 2, lifecycle: "deleted", action: { kind: "unavailable" } });
    expect(
      (
        await openRoomBill({
          roomId: room.roomId,
          key: await importAeadKey(room.roomKey),
          versionNo: 2,
          lifecycle: "deleted",
          ct: fromPgBytea(completion.billCt),
        })
      ).bill,
    ).toMatchObject({ status: "deleted", items: [], totalCents: 0 });
    await expect(
      claimant.redeemRoomLedgerGuest({ roomId: room.roomId, memberToken: guestToken, roomKey: room.roomKey }),
    ).rejects.toMatchObject({ code: "invalid_token" });
  });
});
