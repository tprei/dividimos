import { beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";
import type { AssignmentRoomLedgerCompletion, AssignmentRoomView } from "@/types/assignment-room";
import { buildAssignmentExpense } from "@/lib/assignment-room-money";
import { importAeadKey } from "@/lib/e2ee/aead";
import { fromPgBytea } from "@/lib/e2ee/bytes";
import { openRoomBill } from "@/lib/e2ee/room-bill";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  rpcDecoded,
  type TestUser,
} from "@/test/integration-helpers";
import {
  decodeAssignmentRoomLedgerCompletion,
  decodeAssignmentRoomView,
  decodeFinalizeAssignmentRoomResult,
} from "@/lib/ledger/decode-assignment-room";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { anonymousVisitor, openActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";


type Client = SupabaseClient<Database>;
type CreateArgs = Database["public"]["Functions"]["create_assignment_room"]["Args"];

type RoomView = AssignmentRoomView;

type Completion = {
  roomId: string;
  selfParticipantIndex: number | null;
  action: { kind: string; expenseId?: string; groupId?: string };
};

const HEADER = {
  title: "Conta de conclusão",
  occurredOn: "2026-09-19",
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
};
const ITEMS = [
  {
    description: "Pizza",
    quantityMilliunits: 1_000,
    unitPriceCents: 4_000,
    totalPriceCents: 4_000,
  },
];

function joinToken(fill: string): string {
  return `armj1_${fill.repeat(43)}`;
}

function memberToken(fill: string): string {
  return `armm1_${fill.repeat(43)}`;
}

function roomArgs(host: TestUser, participants: Json[] = []): CreateArgs {
  return {
    p_room_id: crypto.randomUUID(),
    p_group_target: { kind: "new", name: HEADER.title },
    p_header: HEADER,
    p_items: ITEMS,
    p_participants: [
      { id: crypto.randomUUID(), displayName: host.name, userId: host.id },
      ...participants,
    ],
    p_join_token: joinToken("A"),
  };
}

async function rpc<T>(
  client: Client,
  name: keyof Database["public"]["Functions"],
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await client.rpc(name, args as never);
  if (error) throw new Error(error.message);
  return data as T;
}

async function createRoom(client: Client, args: CreateArgs): Promise<RoomView> {
  return rpcDecoded(
    client,
    "create_assignment_room",
    args,
    decodeAssignmentRoomView,
  );
}

async function joinRoom(
  client: Client,
  args: CreateArgs,
  token: string,
  displayName: string,
): Promise<RoomView> {
  return rpc<RoomView>(client, "join_assignment_room", {
    p_room_id: args.p_room_id,
    p_join_token: args.p_join_token,
    p_member_token: token,
    p_display_name: displayName,
  });
}

async function claimFullItem(
  client: Client,
  roomId: string,
  member: string | null,
  itemId: string,
  participantId: string,
  revision: number,
): Promise<RoomView> {
  return rpc<RoomView>(client, "set_assignment_room_claim", {
    p_room_id: roomId,
    p_member_token: member,
    p_item_id: itemId,
    p_participant_id: participantId,
    p_expected_item_revision: revision,
    p_ticks: 120_000,
  });
}

async function closeRoom(
  client: Client,
  roomId: string,
  revision: number,
): Promise<RoomView> {
  return rpc<RoomView>(client, "close_assignment_room", {
    p_room_id: roomId,
    p_expected_revision: revision,
  });
}

async function finalizeRoom(client: Client, view: RoomView) {
  if (view.role !== "host") {
    throw new Error("finalizeRoom expects a host view");
  }
  const built = buildAssignmentExpense(view, [
    { participantIndex: 0, amountCents: 4_000 },
  ]);
  if (!built.ok) throw new Error(JSON.stringify(built.issue));
  return rpcDecoded(
    client,
    "finalize_assignment_room",
    {
      p_room_id: view.room.id,
      p_expected_revision: view.room.revision,
      p_payload: built.value,
    },
    decodeFinalizeAssignmentRoomResult,
  );
}

async function readCompletion(
  client: Client,
  roomId: string,
  member: string | null,
): Promise<Completion> {
  return rpc<Completion>(client, "get_assignment_room_completion", {
    p_room_id: roomId,
    p_member_token: member,
  });
}

describe.skipIf(!isIntegrationTestReady)("assignment room completion RPCs", () => {
  let host: TestUser;
  let guestClaimer: TestUser;
  let invited: TestUser;
  let hostClient: Client;
  let guestClaimerClient: Client;
  let invitedClient: Client;
  let anonClient: Client;

  beforeAll(() => {
    return createTestUsers(3).then(([createdHost, createdClaimer, createdInvited]) => {
      host = createdHost;
      guestClaimer = createdClaimer;
      invited = createdInvited;
      hostClient = authenticateAs(host);
      guestClaimerClient = authenticateAs(guestClaimer);
      invitedClient = authenticateAs(invited);
      anonClient = createClient<Database>(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { auth: { persistSession: false, autoRefreshToken: false } },
      );
    });
  });

  it("returns the right action and bridges an anonymous guest claim", async () => {
    const args = roomArgs(host);
    const created = await createRoom(hostClient, args);
    const guestToken = memberToken("B");
    const joined = await joinRoom(anonClient, args, guestToken, "Convidado");
    let current = await claimFullItem(
      hostClient,
      args.p_room_id,
      null,
      created.room.items[0].id,
      created.room.selfParticipantId,
      created.room.items[0].revision,
    );
    current = await closeRoom(hostClient, args.p_room_id, current.room.revision);
    const finalized = await finalizeRoom(hostClient, current);
    const hostCompletion = await readCompletion(hostClient, args.p_room_id, null);
    expect(hostCompletion).toMatchObject({
      roomId: args.p_room_id,
      selfParticipantIndex: 0,
      action: { kind: "view_expense", expenseId: expect.any(String), groupId: expect.any(String) },
    });

    const anonymousCompletion = await readCompletion(anonClient, args.p_room_id, guestToken);
    expect(anonymousCompletion).toMatchObject({
      selfParticipantIndex: 1,
      action: { kind: "sign_in" },
    });

    const authenticatedGuestCompletion = await readCompletion(
      guestClaimerClient,
      args.p_room_id,
      guestToken,
    );
    expect(authenticatedGuestCompletion).toMatchObject({
      selfParticipantIndex: 1,
      action: { kind: "claim_guest" },
    });

    const ack = await rpc<{ groupId: string }>(guestClaimerClient, "claim_assignment_room_guest", {
      p_room_id: args.p_room_id,
      p_member_token: guestToken,
    });
    expect(ack.groupId).toBe(hostCompletion.action.groupId);
    const claimedRoom = await rpc<RoomView>(
      hostClient,
      "get_assignment_room",
      { p_room_id: args.p_room_id, p_member_token: null },
    );
    // The bridge invalidates once, and broadcast_group keeps the second
    // invalidation because guest_claimed changes the effective bill without
    // updating the expense row.
    expect(claimedRoom.room.revision).toBe(finalized.room.room.revision + 2);

    const afterClaim = await readCompletion(guestClaimerClient, args.p_room_id, guestToken);
    expect(afterClaim.action).toMatchObject({
      kind: "view_expense",
      expenseId: hostCompletion.action.expenseId,
      groupId: hostCompletion.action.groupId,
    });
    expect(joined.room.selfParticipantId).toBeTruthy();
  });

  it("returns accept_invitation for an account participant", async () => {
    const participantId = crypto.randomUUID();
    const args = roomArgs(host, [
      { id: participantId, displayName: invited.name, userId: invited.id },
    ]);
    const created = await createRoom(hostClient, args);
    const invitedToken = memberToken("C");
    const joined = await joinRoom(invitedClient, args, invitedToken, "ignored");
    const claimed = await claimFullItem(
      hostClient,
      args.p_room_id,
      null,
      created.room.items[0].id,
      created.room.selfParticipantId,
      created.room.items[0].revision,
    );
    const closed = await closeRoom(hostClient, args.p_room_id, claimed.room.revision);
    await finalizeRoom(hostClient, closed);

    const completion = await readCompletion(invitedClient, args.p_room_id, invitedToken);
    expect(completion).toMatchObject({
      selfParticipantIndex: 1,
      action: {
        kind: "accept_invitation",
        expenseId: expect.any(String),
        groupId: expect.any(String),
      },
    });
    expect(joined.room.selfParticipantId).toBe(participantId);
  });

  it("denies incomplete rooms and non-guest claim attempts", async () => {
    const args = roomArgs(host);
    const created = await createRoom(hostClient, args);
    expect(
      await expectRpcError(
        hostClient.rpc("get_assignment_room_completion", {
          p_room_id: args.p_room_id,
        }),
      ),
    ).toContain("room_incomplete");
    expect(
      await expectRpcError(
        hostClient.rpc("claim_assignment_room_guest", {
          p_room_id: args.p_room_id,
          p_member_token: memberToken("D"),
        }),
      ),
    ).toContain("room_incomplete");
    expect(
      await expectRpcError(
        anonClient.rpc("claim_assignment_room_guest", {
          p_room_id: args.p_room_id,
          p_member_token: memberToken("E"),
        }),
      ),
    ).toContain("permission denied");
    expect(created.room.status).toBe("open");
  });
});

async function billIndexOf(roomKey: Uint8Array, completion: AssignmentRoomLedgerCompletion, participantId: string) {
  const { participantIndexes } = await openRoomBill({
    roomId: completion.roomId, key: await importAeadKey(roomKey), versionNo: completion.versionNo,
    lifecycle: completion.lifecycle, ct: fromPgBytea(completion.billCt),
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
    hostName: ana.name, groupTarget: { kind: "new", name: HEADER.title }, header: HEADER, items: ITEMS,
  });
  const guest = await room.join(anon, "Convidado");
  const account = await room.join(joiner.client);
  await room.claim(0, [
    { participantId: room.hostParticipantId, ticks: 60_000 },
    { participantId: guest.participantId, ticks: 30_000 },
    { participantId: account.participantId, ticks: 30_000 },
  ]);
  const prepared = await host.prepareRoomFinalize({
    view: await room.close(), roomKey: room.roomKey, payers: [{ participantIndex: 0, amountCents: 4_000 }],
  });
  const { ack, room: finalized } = await prepared.send();
  return { host, joiner, claimer, anon, room, guest, account, groupId: ack.groupId, finalized };
}

describe.skipIf(!isIntegrationTestReady)("encrypted assignment room completion", () => {
  it("returns each viewer's action and canonical bill index, and redeems an anonymous guest", async () => {
    const { host, joiner, claimer, anon, room, guest, account, groupId, finalized } = await finalizedGuestFirstRoom();
    const { roomId, roomKey } = room;

    const hosted = await host.roomLedgerCompletion({ roomId });
    expect(hosted).toMatchObject({ roomId, versionNo: 1, lifecycle: "active", action: { kind: "view_expense", expenseId: roomId, groupId } });
    expect(await billIndexOf(roomKey, hosted, room.hostParticipantId)).toBe(0);

    const anonymous = actorRpcValue(await anon.rpc("get_assignment_room_ledger_completion", {
      p_room_id: roomId, p_member_token: guest.memberToken,
    }), decodeAssignmentRoomLedgerCompletion);
    expect(anonymous.action).toEqual({ kind: "sign_in" });
    expect(JSON.stringify(anonymous)).not.toContain(groupId);
    expect(await billIndexOf(roomKey, anonymous, guest.participantId)).toBe(2);
    expect(await billIndexOf(roomKey, anonymous, account.participantId)).toBe(1);

    expect((await claimer.roomLedgerCompletion({ roomId, memberToken: guest.memberToken })).action)
      .toEqual({ kind: "claim_guest" });
    expect(await claimer.redeemRoomLedgerGuest({ roomId, memberToken: guest.memberToken, roomKey }))
      .toMatchObject({ groupId, expenseId: roomId });
    const claimedRoom = actorRpcValue(await anon.rpc("get_assignment_room", {
      p_room_id: roomId, p_member_token: guest.memberToken,
    }), decodeAssignmentRoomView);
    expect(claimedRoom.room.revision).toBe(finalized.room.revision + 1);
    expect((await claimer.roomLedgerCompletion({ roomId, memberToken: guest.memberToken })).action)
      .toEqual({ kind: "view_expense", expenseId: roomId, groupId });

    const projection = await expectActorsAgree([host, joiner, claimer], groupId);
    expect(new Map(projection.balances.map(({ participantId, netCents }) => [participantId, netCents]))).toEqual(new Map([
      [host.userId, 2_000], [joiner.userId, -1_000], [claimer.userId, -1_000],
    ]));
  });

  it("returns accept_invitation for a named account participant", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const [host, invited] = await Promise.all([ana, bruno].map(createE2eeActor));
    const namedId = crypto.randomUUID();
    const room = await openActorRoom(host, {
      hostName: ana.name, groupTarget: { kind: "new", name: HEADER.title }, header: HEADER, items: ITEMS,
      named: [{ id: namedId, displayName: bruno.name, userId: bruno.id }],
    });
    const joined = await room.join(invited.client, "ignorado");
    expect(joined.participantId).toBe(namedId);
    await room.claim(0, [{ participantId: room.hostParticipantId, ticks: 120_000 }]);
    const { ack } = await (await host.prepareRoomFinalize({
      view: await room.close(), roomKey: room.roomKey, payers: [{ participantIndex: 0, amountCents: 4_000 }],
    })).send();

    const completion = await invited.roomLedgerCompletion({ roomId: room.roomId, memberToken: joined.memberToken });
    expect(completion.action).toEqual({ kind: "accept_invitation", expenseId: room.roomId, groupId: ack.groupId });
    expect(await billIndexOf(room.roomKey, completion, namedId)).toBe(1);
  });

  it("denies incomplete rooms, anonymous redemption and outsiders without a capability", async () => {
    const [ana, diego] = await createTestUsers(2);
    const [host, outsider] = await Promise.all([ana, diego].map(createE2eeActor));
    const anon = anonymousVisitor();
    const room = await openActorRoom(host, {
      hostName: ana.name, groupTarget: { kind: "new", name: HEADER.title }, header: HEADER, items: ITEMS,
    });
    const guest = await room.join(anon, "Convidado");

    expect(await expectRpcError(host.client.rpc("get_assignment_room_ledger_completion", { p_room_id: room.roomId })))
      .toBe("room_incomplete");
    expect(await expectRpcError(host.client.rpc("redeem_assignment_room_ledger_guest", {
      p_room_id: room.roomId, p_member_token: guest.memberToken,
    }))).toBe("room_incomplete");
    expect(await expectRpcError(anon.rpc("redeem_assignment_room_ledger_guest", {
      p_room_id: room.roomId, p_member_token: guest.memberToken,
    }))).toMatch(/permission denied/i);
    expect(room.snapshot().status).toBe("open");

    await room.claim(0, [{ participantId: room.hostParticipantId, ticks: 120_000 }]);
    await (await host.prepareRoomFinalize({
      view: await room.close(), roomKey: room.roomKey, payers: [{ participantIndex: 0, amountCents: 4_000 }],
    })).send();
    expect(await expectRpcError(outsider.client.rpc("get_assignment_room_ledger_completion", { p_room_id: room.roomId })))
      .toBe("not_a_member");
    expect(await expectRpcError(anon.rpc("get_assignment_room_ledger_completion", { p_room_id: room.roomId })))
      .toBe("unauthenticated");
    expect(await expectRpcError(outsider.client.rpc("get_assignment_room_key", { p_room_id: room.roomId })))
      .toBe("not_a_member");
  });
});
