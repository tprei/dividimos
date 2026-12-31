import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/backend/database";
import type { AssignmentGroupTarget, CreateRoomInput } from "@/rooms/domain/room";
import { decodeOpenRooms } from "@/rooms/infrastructure/room-wire";
import type { SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { openSealedRoomSummary, openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  anonymousVisitor,
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  rpcDecoded,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { hostPays, openActorRoom, prepareHostRoom } from "@/test/e2ee-actor-room";
import { rpcOk } from "@/test/e2ee-rpc-test-support";
import {
  cancelRoomCall,
  claimCall,
  closeRoomCall,
  enterRoomCall,
  joinToken,
  randomMemberToken,
  removeParticipantCall,
  sealedRoomView,
  type CreateRoomArgs,
} from "@/test/room-rpc";

type Client = SupabaseClient<Database>;

interface OpenRoom {
  id: string;
  host: { id: string; name: string };
  createdAt: string;
  joined: boolean;
}

interface RoomsResponse {
  rooms: OpenRoom[];
}

const HEADER = {
  title: "Conta do grupo",
  occurredOn: "2026-09-26",
  serviceFeeBasisPoints: 1_000,
  fixedFeeCents: 100,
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
const ROOM_TOTAL_CENTS = 4_500;

function existingTarget(groupId: string): AssignmentGroupTarget {
  return { kind: "existing", groupId };
}

async function roomArgs(host: TestUser, groupTarget: AssignmentGroupTarget): Promise<CreateRoomArgs> {
  return (await prepareHostRoom(host, { groupTarget, header: HEADER, items: ITEMS })).args;
}

async function createRoom(client: Client, args: Promise<CreateRoomArgs>): Promise<SealedRoomView> {
  return sealedRoomView(client.rpc("create_assignment_room", await args));
}

async function roomKeyFor(user: TestUser, roomId: string): Promise<CryptoKey> {
  const actor = await createE2eeActor(user);
  const roomKey = await actor.openRoomKey(roomId);
  return importAeadKey(roomKey);
}

/** An enter request under a name sealed with a key the room does not have. */
function enterAsStranger(client: Client, roomId: string, memberToken: string) {
  const roomKey = crypto.getRandomValues(new Uint8Array(32));
  return enterRoomCall(client, { roomId, roomKey }, { memberToken, displayName: "Estranho" });
}

async function enterRoom(client: Client, user: TestUser, roomId: string, token: string): Promise<SealedRoomView> {
  const roomKey = await (await createE2eeActor(user)).openRoomKey(roomId);
  return sealedRoomView(enterRoomCall(client, { roomId, roomKey }, { memberToken: token, displayName: user.name }));
}

async function claimEveryItemAsHost(hostClient: Client, created: SealedRoomView): Promise<SealedRoomView> {
  let view = created;
  for (const item of created.room.items) {
    const claim = { memberToken: null, item, participantId: created.room.selfParticipantId, ticks: 120_000 };
    view = await sealedRoomView(claimCall(hostClient, created.room.id, claim));
  }
  return view;
}

async function finalizeRoom(host: TestUser, hostClient: Client, created: SealedRoomView): Promise<void> {
  const claimed = await claimEveryItemAsHost(hostClient, created);
  const closed = await sealedRoomView(closeRoomCall(hostClient, created.room.id, claimed.room.revision));
  const actor = await createE2eeActor(host);
  const roomKey = await actor.openRoomKey(created.room.id);
  const view = await openSealedRoomView(closed, await importAeadKey(roomKey));
  if (view.role !== "host") {
    throw new Error("expected a host view after closing the room");
  }
  const prepared = await actor.prepareRoomFinalize(hostPays({ roomKey }, view, view.room.totalCents));
  await prepared.send();
}

describe.skipIf(!isIntegrationTestReady)("assignment rooms for existing groups", () => {
  let host: TestUser;
  let member: TestUser;
  let invitedOnly: TestUser;
  let latecomer: TestUser;
  let outsider: TestUser;
  let leftMember: TestUser;
  let removedMember: TestUser;
  let hostClient: Client;
  let memberClient: Client;
  let invitedOnlyClient: Client;
  let latecomerClient: Client;
  let outsiderClient: Client;
  let leftMemberClient: Client;
  let removedMemberClient: Client;
  let anonClient: Client;
  let groupId: string;
  let otherGroupId: string;

  beforeAll(async () => {
    [host, member, invitedOnly, latecomer, outsider, leftMember, removedMember] = await createTestUsers(7);
    hostClient = authenticateAs(host);
    memberClient = authenticateAs(member);
    invitedOnlyClient = authenticateAs(invitedOnly);
    latecomerClient = authenticateAs(latecomer);
    outsiderClient = authenticateAs(outsider);
    leftMemberClient = authenticateAs(leftMember);
    removedMemberClient = authenticateAs(removedMember);
    anonClient = anonymousVisitor();

    groupId = await createKeyedGroup({
      owner: host,
      accepted: [member, latecomer, leftMember, removedMember],
      invited: [invitedOnly],
      name: "Grupo salas",
    });
    otherGroupId = await createKeyedGroup({
      owner: host,
      accepted: [member],
      name: "Outro grupo",
    });
  });

  it("lists the group's open rooms newest first with exactly the documented keys", async () => {
    const older = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
    const newer = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));

    const list = await rpcOk<RoomsResponse>(memberClient, "list_open_assignment_rooms", {
      p_group_id: groupId,
    });
    const ids = list.rooms.map((room) => room.id);
    expect(ids.indexOf(newer.room.id)).toBeLessThan(ids.indexOf(older.room.id));

    const entry = list.rooms.find((room) => room.id === newer.room.id);
    expect(entry).toBeDefined();
    expect(Object.keys(entry!).sort()).toEqual([
      "claimers",
      "createdAt",
      "expenseId",
      "groupId",
      "headerCt",
      "host",
      "id",
      "itemCount",
      "joined",
      "ownedItemCount",
      "revision",
      "status",
      "summaryCt",
    ]);
    const decodedList = await rpcDecoded(
      memberClient,
      "list_open_assignment_rooms",
      { p_group_id: groupId },
      decodeOpenRooms,
    );
    const decodedEntry = decodedList.find((room) => room.id === newer.room.id);
    if (!decodedEntry) throw new Error("newer room missing from the decoded list");
    const summary = await openSealedRoomSummary(decodedEntry, await roomKeyFor(member, newer.room.id));
    if (summary.locked) throw new Error("expected the member to open the room summary");
    expect(summary.title).toBe(HEADER.title);
    expect(summary.occurredOn).toBe(HEADER.occurredOn);
    expect(summary.totalCents).toBe(ROOM_TOTAL_CENTS);
    expect(entry!.host.id).toBe(host.id);
    expect(entry!.host.name).toBe(host.name);
    expect(typeof entry!.createdAt).toBe("string");
    expect(entry!.joined).toBe(false);
  });

  it("reports joined false for members, true for the host, and true after entering", async () => {
    const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));

    const before = await rpcOk<RoomsResponse>(memberClient, "list_open_assignment_rooms", {
      p_group_id: groupId,
    });
    expect(before.rooms.find((room) => room.id === created.room.id)?.joined).toBe(false);

    const hostList = await rpcOk<RoomsResponse>(hostClient, "list_open_assignment_rooms", {
      p_group_id: groupId,
    });
    expect(hostList.rooms.find((room) => room.id === created.room.id)?.joined).toBe(true);

    await enterRoom(memberClient, member, created.room.id, randomMemberToken());

    const after = await rpcOk<RoomsResponse>(memberClient, "list_open_assignment_rooms", {
      p_group_id: groupId,
    });
    expect(after.rooms.find((room) => room.id === created.room.id)?.joined).toBe(true);
  });

  it("excludes closed, cancelled, finalized, other-group and new-target rooms", async () => {
    const closed = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
    const claimedClosed = await claimEveryItemAsHost(hostClient, closed);
    await sealedRoomView(closeRoomCall(hostClient, closed.room.id, claimedClosed.room.revision));

    const cancelled = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
    await sealedRoomView(cancelRoomCall(hostClient, cancelled.room.id, cancelled.room.revision));

    const finalized = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
    await finalizeRoom(host, hostClient, finalized);

    const otherGroup = await createRoom(hostClient, roomArgs(host, existingTarget(otherGroupId)));
    const newTarget = await createRoom(hostClient, roomArgs(host, { kind: "new", name: "Sala nova" }));

    const excluded = [closed.room.id, cancelled.room.id, finalized.room.id, otherGroup.room.id, newTarget.room.id];
    const list = await rpcOk<RoomsResponse>(memberClient, "list_open_assignment_rooms", {
      p_group_id: groupId,
    });
    const ids = list.rooms.map((room) => room.id);
    for (const roomId of excluded) {
      expect(ids).not.toContain(roomId);
    }
  });

  it("refuses list and enter to invited-only members, outsiders and anon", async () => {
    const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));

    await expect(
      expectRpcError(invitedOnlyClient.rpc("list_open_assignment_rooms", { p_group_id: groupId })),
    ).resolves.toContain("not_a_member");
    await expect(
      expectRpcError(outsiderClient.rpc("list_open_assignment_rooms", { p_group_id: groupId })),
    ).resolves.toContain("not_a_member");

    await expect(
      expectRpcError(anonClient.rpc("list_open_assignment_rooms", { p_group_id: groupId })),
    ).resolves.toMatch(/permission denied/);
    await expect(expectRpcError(enterAsStranger(anonClient, created.room.id, randomMemberToken()))).resolves.toMatch(
      /permission denied/,
    );
  });

  it("admits a member by membership and the issued token claims their own item", async () => {
    const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
    const token = randomMemberToken();

    const view = await enterRoom(memberClient, member, created.room.id, token);
    const opened = await openSealedRoomView(view, await roomKeyFor(member, created.room.id));
    expect(opened.role).toBe("participant");
    const self = opened.room.participants.find((participant) => participant.id === view.room.selfParticipantId);
    expect(self?.displayName).toBe(member.name);
    expect(self?.isGuest).toBe(false);
    expect(self?.removed).toBe(false);

    const item = view.room.items[0];
    const claim = { memberToken: token, item, participantId: view.room.selfParticipantId, ticks: 60_000 };
    const claimed = await sealedRoomView(claimCall(memberClient, created.room.id, claim));
    expect(claimed.room.claims).toContainEqual({
      itemId: item.id,
      participantId: view.room.selfParticipantId,
      ticks: 60_000,
    });
  });

  it("rotates the member token on re-enter and retires the old one", async () => {
    const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
    const firstToken = randomMemberToken();
    const first = await enterRoom(memberClient, member, created.room.id, firstToken);
    const secondToken = randomMemberToken();
    const second = await enterRoom(memberClient, member, created.room.id, secondToken);

    expect(second.room.selfParticipantId).toBe(first.room.selfParticipantId);
    expect(second.room.participants.filter((p) => !p.removed)).toEqual(
      first.room.participants.filter((p) => !p.removed),
    );

    const item = second.room.items[0];
    await expect(
      expectRpcError(
        claimCall(memberClient, created.room.id, {
          memberToken: firstToken,
          item,
          participantId: second.room.selfParticipantId,
          ticks: 60_000,
        }),
      ),
    ).resolves.toContain("invalid_token");
  });

  it("refuses outsiders, invited-only members and new-target rooms with not_a_member", async () => {
    const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));

    await expect(
      expectRpcError(enterAsStranger(outsiderClient, created.room.id, randomMemberToken())),
    ).resolves.toContain("not_a_member");

    await expect(
      expectRpcError(enterAsStranger(invitedOnlyClient, created.room.id, randomMemberToken())),
    ).resolves.toContain("not_a_member");

    const newTarget = await createRoom(hostClient, roomArgs(host, { kind: "new", name: "Sala nova" }));
    await expect(
      expectRpcError(enterAsStranger(memberClient, newTarget.room.id, randomMemberToken())),
    ).resolves.toContain("not_a_member");
  });

  it("rejects malformed tokens with invalid_token and unknown rooms with room_not_found", async () => {
    const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));

    await expect(expectRpcError(enterAsStranger(memberClient, created.room.id, "not-a-token"))).resolves.toContain(
      "invalid_token",
    );

    const unknownRoomId = crypto.randomUUID();

    await expect(expectRpcError(enterAsStranger(memberClient, unknownRoomId, randomMemberToken()))).resolves.toContain(
      "room_not_found",
    );
  });

  it("gives room_closed to new participants on a closed room but lets participants re-enter", async () => {
    const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
    const firstToken = randomMemberToken();
    const first = await enterRoom(memberClient, member, created.room.id, firstToken);

    const claimed = await claimEveryItemAsHost(hostClient, created);
    await sealedRoomView(closeRoomCall(hostClient, created.room.id, claimed.room.revision));

    await expect(
      expectRpcError(enterAsStranger(latecomerClient, created.room.id, randomMemberToken())),
    ).resolves.toContain("room_closed");

    const reEntered = await enterRoom(memberClient, member, created.room.id, randomMemberToken());
    expect(reEntered.room.selfParticipantId).toBe(first.room.selfParticipantId);
    expect(reEntered.room.status).toBe("closed");
  });

  it("gives room_cancelled to a member of a cancelled room", async () => {
    const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
    const joined = await enterRoom(memberClient, member, created.room.id, randomMemberToken());
    await sealedRoomView(cancelRoomCall(hostClient, created.room.id, joined.room.revision));

    await expect(
      expectRpcError(enterAsStranger(memberClient, created.room.id, randomMemberToken())),
    ).resolves.toContain("room_cancelled");

    await expect(
      expectRpcError(enterAsStranger(latecomerClient, created.room.id, randomMemberToken())),
    ).resolves.toContain("room_cancelled");
  });

  it("keeps a host-removed participant out with invalid_token", async () => {
    const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
    const view = await enterRoom(memberClient, member, created.room.id, randomMemberToken());

    await sealedRoomView(
      removeParticipantCall(hostClient, created.room.id, {
        participantId: view.room.selfParticipantId,
        revision: view.room.revision,
        joinToken: joinToken("A"),
      }),
    );

    await expect(
      expectRpcError(enterAsStranger(memberClient, created.room.id, randomMemberToken())),
    ).resolves.toContain("invalid_token");
  });

  it("hides a room from the list of a member the host removed, others still see it", async () => {
    const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
    const view = await enterRoom(memberClient, member, created.room.id, randomMemberToken());

    const before = await rpcOk<RoomsResponse>(memberClient, "list_open_assignment_rooms", {
      p_group_id: groupId,
    });
    expect(before.rooms.some((room) => room.id === created.room.id)).toBe(true);

    await sealedRoomView(
      removeParticipantCall(hostClient, created.room.id, {
        participantId: view.room.selfParticipantId,
        revision: view.room.revision,
        joinToken: joinToken("A"),
      }),
    );

    const after = await rpcOk<RoomsResponse>(memberClient, "list_open_assignment_rooms", {
      p_group_id: groupId,
    });
    expect(after.rooms.some((room) => room.id === created.room.id)).toBe(false);

    const latecomerList = await rpcOk<RoomsResponse>(latecomerClient, "list_open_assignment_rooms", {
      p_group_id: groupId,
    });
    expect(latecomerList.rooms.some((room) => room.id === created.room.id)).toBe(true);
  });

  it("returns the same participant when the identical token is retried", async () => {
    const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
    const token = randomMemberToken();
    const first = await enterRoom(memberClient, member, created.room.id, token);
    const retry = await enterRoom(memberClient, member, created.room.id, token);

    expect(retry.room.selfParticipantId).toBe(first.room.selfParticipantId);
    expect(retry.room.participants.filter((p) => !p.removed)).toEqual(
      first.room.participants.filter((p) => !p.removed),
    );
  });

  it("lets an existing participant re-enter a finalized room", async () => {
    const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
    const first = await enterRoom(memberClient, member, created.room.id, randomMemberToken());
    await finalizeRoom(host, hostClient, created);

    const reEntered = await enterRoom(memberClient, member, created.room.id, randomMemberToken());
    expect(reEntered.room.selfParticipantId).toBe(first.room.selfParticipantId);
    expect(reEntered.room.status).toBe("finalized");
  });

  it("caps active participants at 50", async () => {
    const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
    await withPg((client) =>
      client.query(
        "insert into public.assignment_room_participants " +
          "(room_id, id, ordinal, person_ct, user_id) " +
          "select $1, gen_random_uuid(), ordinal, decode(repeat('00', 64), 'hex'), null " +
          "from generate_series(1, 49) as ordinal",
        [created.room.id],
      ),
    );

    await expect(
      expectRpcError(enterAsStranger(memberClient, created.room.id, randomMemberToken())),
    ).resolves.toContain("too_many_participants");
  });

  it("denies list and enter to members who left or were removed", async () => {
    await rpcOk(leftMemberClient, "leave_group", { p_group_id: groupId });
    await rpcOk(hostClient, "remove_member", {
      p_group_id: groupId,
      p_user_id: removedMember.id,
    });
    const actor = await createE2eeActor(host);
    await actor.rotate(groupId);
    const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));

    for (const client of [leftMemberClient, removedMemberClient]) {
      await expect(
        expectRpcError(client.rpc("list_open_assignment_rooms", { p_group_id: groupId })),
      ).resolves.toContain("not_a_member");
      await expect(expectRpcError(enterAsStranger(client, created.room.id, randomMemberToken()))).resolves.toContain(
        "not_a_member",
      );
    }
  });
});

describe.skipIf(!isIntegrationTestReady)("encrypted assignment rooms for existing groups", () => {
  it("excludes a ledger-finalized room from the group's open rooms", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, member] = await Promise.all([ana, bruno].map(createE2eeActor));
    const target = { kind: "existing" as const, groupId };
    const open = await openActorRoom(host, { hostName: ana.name, groupTarget: target, header: HEADER, items: ITEMS });
    const finalizing = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: target,
      header: HEADER,
      items: ITEMS,
    });
    await finalizing.claim(0, [{ participantId: finalizing.hostParticipantId, ticks: 120_000 }]);
    const { room: finalized } = await (
      await host.prepareRoomFinalize(hostPays(finalizing, await finalizing.close(), ROOM_TOTAL_CENTS))
    ).send();
    expect(finalized.room.status).toBe("finalized");

    const listed = await rpcDecoded(
      member.client,
      "list_open_assignment_rooms",
      { p_group_id: groupId },
      decodeOpenRooms,
    );
    expect(listed.map(({ id }) => id)).toEqual([open.roomId]);
  });
});
