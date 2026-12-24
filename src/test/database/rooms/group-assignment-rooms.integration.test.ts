import { beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/backend/database";
import type { AssignmentGroupTarget } from "@/rooms/domain/room";
import { decodeOpenAssignmentRooms } from "@/rooms/infrastructure/room-wire";
import { decodeSealedRoomView, type SealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sealRoomPerson } from "@/rooms/infrastructure/room-draft-format";
import { openSealedRoomSummary, openSealedRoomView } from "@/rooms/infrastructure/open-room-view";
import type { CreateAssignmentRoomInput } from "@/rooms/application/room-actions";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  rpcDecoded,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { openActorRoom, prepareActorKeyedRoom } from "@/test/e2ee-actor-room";

type Client = SupabaseClient<Database>;
type CreateArgs =
  Database["public"]["Functions"]["create_assignment_room"]["Args"];
type SlotArgs = { p_participant_id: string; p_person_ct: string };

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
};
const ITEMS: CreateAssignmentRoomInput["items"] = [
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

function joinToken(fill: string): string {
  return `armj1_${fill.repeat(43)}`;
}

function memberToken(): string {
  const random = crypto.randomUUID().replaceAll("-", "") + "AAAAAAAAAAA";
  return `armm1_${random}`;
}

async function roomArgs(host: TestUser, groupTarget: AssignmentGroupTarget): Promise<CreateArgs> {
  const { args } = await prepareActorKeyedRoom(await createE2eeActor(host), {
    groupTarget,
    header: HEADER,
    items: ITEMS,
    participants: [{ id: crypto.randomUUID(), displayName: host.name, userId: host.id }],
  });
  return args;
}

async function rpc<T>(
  client: Client,
  name: keyof Database["public"]["Functions"],
  args: Record<string, unknown>
): Promise<T> {
  const { data, error } = await client.rpc(name, args as never);
  if (error) throw new Error(error.message);
  return data as T;
}

async function rpcRoom(
  client: Client,
  name: keyof Database["public"]["Functions"],
  args: Record<string, unknown>
): Promise<SealedRoomView> {
  return rpcDecoded(client, name, args as never, decodeSealedRoomView);
}

async function createRoom(client: Client, args: Promise<CreateArgs>): Promise<SealedRoomView> {
  return rpcRoom(client, "create_assignment_room", await args);
}

async function roomKeyFor(user: TestUser, roomId: string): Promise<CryptoKey> {
  const actor = await createE2eeActor(user);
  const roomKey = await actor.openRoomKey(roomId);
  return importAeadKey(roomKey);
}

async function sealedSlot(roomId: string, displayName: string, key: CryptoKey): Promise<SlotArgs> {
  const participantId = crypto.randomUUID();
  const person = await sealRoomPerson({
    roomId,
    slotId: participantId,
    key,
    person: { v: 1, displayName, avatarUrl: null },
  });
  return { p_participant_id: participantId, p_person_ct: toPgBytea(person) };
}

async function strangerSlot(roomId: string): Promise<SlotArgs> {
  const key = await importAeadKey(crypto.getRandomValues(new Uint8Array(32)));
  return sealedSlot(roomId, "Estranho", key);
}

async function enterRoom(
  client: Client,
  user: TestUser,
  roomId: string,
  token: string,
): Promise<SealedRoomView> {
  return rpcRoom(client, "enter_group_assignment_room", {
    p_room_id: roomId,
    p_member_token: token,
    ...(await sealedSlot(roomId, user.name, await roomKeyFor(user, roomId))),
  });
}

async function claimItem(
  client: Client,
  roomId: string,
  itemId: string,
  itemRevision: number,
  participantId: string,
  ticks: number
): Promise<SealedRoomView> {
  return rpcRoom(client, "set_assignment_room_claim", {
    p_room_id: roomId,
    p_member_token: null,
    p_item_id: itemId,
    p_participant_id: participantId,
    p_expected_item_revision: itemRevision,
    p_ticks: ticks,
  });
}

async function closeRoom(
  client: Client,
  roomId: string,
  expectedRevision: number
): Promise<SealedRoomView> {
  return rpcRoom(client, "close_assignment_room", {
    p_room_id: roomId,
    p_expected_revision: expectedRevision,
  });
}

async function claimEveryItemAsHost(
  hostClient: Client,
  created: SealedRoomView,
): Promise<SealedRoomView> {
  let view = created;
  for (const item of created.room.items) {
    view = await claimItem(
      hostClient,
      created.room.id,
      item.id,
      item.revision,
      created.room.selfParticipantId,
      120_000
    );
  }
  return view;
}

async function finalizeRoom(
  host: TestUser,
  hostClient: Client,
  created: SealedRoomView,
): Promise<void> {
  const claimed = await claimEveryItemAsHost(hostClient, created);
  const closed = await closeRoom(hostClient, created.room.id, claimed.room.revision);
  const actor = await createE2eeActor(host);
  const roomKey = await actor.openRoomKey(created.room.id);
  const view = await openSealedRoomView(closed, await importAeadKey(roomKey));
  if (view.role !== "host") {
    throw new Error("expected a host view after closing the room");
  }
  const prepared = await actor.prepareRoomFinalize({
    view,
    roomKey,
    payers: [{ participantIndex: 0, amountCents: view.room.totalCents }],
  });
  await prepared.send();
}

describe.skipIf(!isIntegrationTestReady)(
  "assignment rooms for existing groups",
  () => {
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
      [host, member, invitedOnly, latecomer, outsider, leftMember, removedMember] =
        await createTestUsers(7);
      hostClient = authenticateAs(host);
      memberClient = authenticateAs(member);
      invitedOnlyClient = authenticateAs(invitedOnly);
      latecomerClient = authenticateAs(latecomer);
      outsiderClient = authenticateAs(outsider);
      leftMemberClient = authenticateAs(leftMember);
      removedMemberClient = authenticateAs(removedMember);
      anonClient = createClient<Database>(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { auth: { persistSession: false, autoRefreshToken: false } }
      );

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

      const list = await rpc<RoomsResponse>(memberClient, "list_open_assignment_rooms", {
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
        decodeOpenAssignmentRooms,
      );
      const decodedEntry = decodedList.find((room) => room.id === newer.room.id);
      if (!decodedEntry) throw new Error("newer room missing from the decoded list");
      const summary = await openSealedRoomSummary(
        decodedEntry,
        await roomKeyFor(member, newer.room.id),
      );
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

      const before = await rpc<RoomsResponse>(memberClient, "list_open_assignment_rooms", {
        p_group_id: groupId,
      });
      expect(before.rooms.find((room) => room.id === created.room.id)?.joined).toBe(false);

      const hostList = await rpc<RoomsResponse>(hostClient, "list_open_assignment_rooms", {
        p_group_id: groupId,
      });
      expect(hostList.rooms.find((room) => room.id === created.room.id)?.joined).toBe(true);

      await enterRoom(memberClient, member, created.room.id, memberToken());

      const after = await rpc<RoomsResponse>(memberClient, "list_open_assignment_rooms", {
        p_group_id: groupId,
      });
      expect(after.rooms.find((room) => room.id === created.room.id)?.joined).toBe(true);
    });

    it("excludes closed, cancelled, finalized, other-group and new-target rooms", async () => {
      const closed = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
      const claimedClosed = await claimEveryItemAsHost(hostClient, closed);
      await closeRoom(hostClient, closed.room.id, claimedClosed.room.revision);

      const cancelled = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
      await rpc(hostClient, "cancel_assignment_room", {
        p_room_id: cancelled.room.id,
        p_expected_revision: cancelled.room.revision,
      });

      const finalized = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
      await finalizeRoom(host, hostClient, finalized);

      const otherGroup = await createRoom(
        hostClient,
        roomArgs(host, existingTarget(otherGroupId))
      );
      const newTarget = await createRoom(
        hostClient,
        roomArgs(host, { kind: "new", name: "Sala nova" })
      );

      const excluded = [
        closed.room.id,
        cancelled.room.id,
        finalized.room.id,
        otherGroup.room.id,
        newTarget.room.id,
      ];
      const list = await rpc<RoomsResponse>(memberClient, "list_open_assignment_rooms", {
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
        expectRpcError(
          invitedOnlyClient.rpc("list_open_assignment_rooms", { p_group_id: groupId })
        )
      ).resolves.toContain("not_a_member");
      await expect(
        expectRpcError(
          outsiderClient.rpc("list_open_assignment_rooms", { p_group_id: groupId })
        )
      ).resolves.toContain("not_a_member");

      await expect(
        expectRpcError(
          anonClient.rpc("list_open_assignment_rooms", { p_group_id: groupId })
        )
      ).resolves.toMatch(/permission denied/);
      await expect(
        expectRpcError(
          anonClient.rpc("enter_group_assignment_room", {
            p_room_id: created.room.id,
            p_member_token: memberToken(),
            ...(await strangerSlot(created.room.id)),
          })
        )
      ).resolves.toMatch(/permission denied/);
    });

    it("admits a member by membership and the issued token claims their own item", async () => {
      const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
      const token = memberToken();

      const view = await enterRoom(memberClient, member, created.room.id, token);
      const opened = await openSealedRoomView(view, await roomKeyFor(member, created.room.id));
      expect(opened.role).toBe("participant");
      const self = opened.room.participants.find(
        (participant) => participant.id === view.room.selfParticipantId
      );
      expect(self?.displayName).toBe(member.name);
      expect(self?.isGuest).toBe(false);
      expect(self?.removed).toBe(false);

      const item = view.room.items[0];
      const claimed = await rpcRoom(memberClient, "set_assignment_room_claim", {
        p_room_id: created.room.id,
        p_member_token: token,
        p_item_id: item.id,
        p_participant_id: view.room.selfParticipantId,
        p_expected_item_revision: item.revision,
        p_ticks: 60_000,
      });
      expect(claimed.room.claims).toContainEqual({
        itemId: item.id,
        participantId: view.room.selfParticipantId,
        ticks: 60_000,
      });
    });

    it("rotates the member token on re-enter and retires the old one", async () => {
      const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
      const firstToken = memberToken();
      const first = await enterRoom(memberClient, member, created.room.id, firstToken);
      const secondToken = memberToken();
      const second = await enterRoom(memberClient, member, created.room.id, secondToken);

      expect(second.room.selfParticipantId).toBe(first.room.selfParticipantId);
      expect(second.room.participants.filter((p) => !p.removed)).toEqual(
        first.room.participants.filter((p) => !p.removed)
      );

      const item = second.room.items[0];
      await expect(
        expectRpcError(
          memberClient.rpc("set_assignment_room_claim", {
            p_room_id: created.room.id,
            p_member_token: firstToken,
            p_item_id: item.id,
            p_participant_id: second.room.selfParticipantId,
            p_expected_item_revision: item.revision,
            p_ticks: 60_000,
          })
        )
      ).resolves.toContain("invalid_token");
    });

    it("refuses outsiders, invited-only members and new-target rooms with not_a_member", async () => {
      const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));

      await expect(
        expectRpcError(
          outsiderClient.rpc("enter_group_assignment_room", {
            p_room_id: created.room.id,
            p_member_token: memberToken(),
            ...(await strangerSlot(created.room.id)),
          })
        )
      ).resolves.toContain("not_a_member");

      await expect(
        expectRpcError(
          invitedOnlyClient.rpc("enter_group_assignment_room", {
            p_room_id: created.room.id,
            p_member_token: memberToken(),
            ...(await strangerSlot(created.room.id)),
          })
        )
      ).resolves.toContain("not_a_member");

      const newTarget = await createRoom(
        hostClient,
        roomArgs(host, { kind: "new", name: "Sala nova" })
      );
      await expect(
        expectRpcError(
          memberClient.rpc("enter_group_assignment_room", {
            p_room_id: newTarget.room.id,
            p_member_token: memberToken(),
            ...(await strangerSlot(newTarget.room.id)),
          })
        )
      ).resolves.toContain("not_a_member");
    });

    it("rejects malformed tokens with invalid_token and unknown rooms with room_not_found", async () => {
      const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));

      await expect(
        expectRpcError(
          memberClient.rpc("enter_group_assignment_room", {
            p_room_id: created.room.id,
            p_member_token: "not-a-token",
            ...(await strangerSlot(created.room.id)),
          })
        )
      ).resolves.toContain("invalid_token");

      const unknownRoomId = crypto.randomUUID();

      await expect(
        expectRpcError(
          memberClient.rpc("enter_group_assignment_room", {
            p_room_id: unknownRoomId,
            p_member_token: memberToken(),
            ...(await strangerSlot(unknownRoomId)),
          })
        )
      ).resolves.toContain("room_not_found");
    });

    it("gives room_closed to new participants on a closed room but lets participants re-enter", async () => {
      const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
      const firstToken = memberToken();
      const first = await enterRoom(memberClient, member, created.room.id, firstToken);

      const claimed = await claimEveryItemAsHost(hostClient, created);
      await closeRoom(hostClient, created.room.id, claimed.room.revision);

      await expect(
        expectRpcError(
          latecomerClient.rpc("enter_group_assignment_room", {
            p_room_id: created.room.id,
            p_member_token: memberToken(),
            ...(await strangerSlot(created.room.id)),
          })
        )
      ).resolves.toContain("room_closed");

      const reEntered = await enterRoom(memberClient, member, created.room.id, memberToken());
      expect(reEntered.room.selfParticipantId).toBe(first.room.selfParticipantId);
      expect(reEntered.room.status).toBe("closed");
    });

    it("gives room_cancelled to a member of a cancelled room", async () => {
      const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
      const joined = await enterRoom(memberClient, member, created.room.id, memberToken());
      await rpc(hostClient, "cancel_assignment_room", {
        p_room_id: created.room.id,
        p_expected_revision: joined.room.revision,
      });

      await expect(
        expectRpcError(
          memberClient.rpc("enter_group_assignment_room", {
            p_room_id: created.room.id,
            p_member_token: memberToken(),
            ...(await strangerSlot(created.room.id)),
          })
        )
      ).resolves.toContain("room_cancelled");

      await expect(
        expectRpcError(
          latecomerClient.rpc("enter_group_assignment_room", {
            p_room_id: created.room.id,
            p_member_token: memberToken(),
            ...(await strangerSlot(created.room.id)),
          })
        )
      ).resolves.toContain("room_cancelled");
    });

    it("keeps a host-removed participant out with invalid_token", async () => {
      const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
      const view = await enterRoom(memberClient, member, created.room.id, memberToken());

      await rpc(hostClient, "remove_assignment_room_participant", {
        p_room_id: created.room.id,
        p_participant_id: view.room.selfParticipantId,
        p_expected_revision: view.room.revision,
        p_join_token: joinToken("A"),
      });

      await expect(
        expectRpcError(
          memberClient.rpc("enter_group_assignment_room", {
            p_room_id: created.room.id,
            p_member_token: memberToken(),
            ...(await strangerSlot(created.room.id)),
          })
        )
      ).resolves.toContain("invalid_token");
    });

    it("hides a room from the list of a member the host removed, others still see it", async () => {
      const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
      const view = await enterRoom(memberClient, member, created.room.id, memberToken());

      const before = await rpc<RoomsResponse>(memberClient, "list_open_assignment_rooms", {
        p_group_id: groupId,
      });
      expect(before.rooms.some((room) => room.id === created.room.id)).toBe(true);

      await rpc(hostClient, "remove_assignment_room_participant", {
        p_room_id: created.room.id,
        p_participant_id: view.room.selfParticipantId,
        p_expected_revision: view.room.revision,
        p_join_token: joinToken("A"),
      });

      const after = await rpc<RoomsResponse>(memberClient, "list_open_assignment_rooms", {
        p_group_id: groupId,
      });
      expect(after.rooms.some((room) => room.id === created.room.id)).toBe(false);

      const latecomerList = await rpc<RoomsResponse>(latecomerClient, "list_open_assignment_rooms", {
        p_group_id: groupId,
      });
      expect(latecomerList.rooms.some((room) => room.id === created.room.id)).toBe(true);
    });

    it("returns the same participant when the identical token is retried", async () => {
      const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
      const token = memberToken();
      const first = await enterRoom(memberClient, member, created.room.id, token);
      const retry = await enterRoom(memberClient, member, created.room.id, token);

      expect(retry.room.selfParticipantId).toBe(first.room.selfParticipantId);
      expect(retry.room.participants.filter((p) => !p.removed)).toEqual(
        first.room.participants.filter((p) => !p.removed)
      );
    });

    it("lets an existing participant re-enter a finalized room", async () => {
      const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));
      const first = await enterRoom(memberClient, member, created.room.id, memberToken());
      await finalizeRoom(host, hostClient, created);

      const reEntered = await enterRoom(memberClient, member, created.room.id, memberToken());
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
          [created.room.id]
        )
      );

      await expect(
        expectRpcError(
          memberClient.rpc("enter_group_assignment_room", {
            p_room_id: created.room.id,
            p_member_token: memberToken(),
            ...(await strangerSlot(created.room.id)),
          })
        )
      ).resolves.toContain("too_many_participants");
    });

    it("denies list and enter to members who left or were removed", async () => {
      await rpc(leftMemberClient, "leave_group", { p_group_id: groupId });
      await rpc(hostClient, "remove_member", {
        p_group_id: groupId,
        p_user_id: removedMember.id,
      });
      const actor = await createE2eeActor(host);
      await actor.rotate(groupId);
      const created = await createRoom(hostClient, roomArgs(host, existingTarget(groupId)));

      for (const client of [leftMemberClient, removedMemberClient]) {
        await expect(
          expectRpcError(client.rpc("list_open_assignment_rooms", { p_group_id: groupId }))
        ).resolves.toContain("not_a_member");
        await expect(
          expectRpcError(
            client.rpc("enter_group_assignment_room", {
              p_room_id: created.room.id,
              p_member_token: memberToken(),
              ...(await strangerSlot(created.room.id)),
            })
          )
        ).resolves.toContain("not_a_member");
      }
    });
  }
);

describe.skipIf(!isIntegrationTestReady)("encrypted assignment rooms for existing groups", () => {
  it("excludes a ledger-finalized room from the group's open rooms", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, member] = await Promise.all([ana, bruno].map(createE2eeActor));
    const target = { kind: "existing" as const, groupId };
    const open = await openActorRoom(host, { hostName: ana.name, groupTarget: target, header: HEADER, items: ITEMS });
    const finalizing = await openActorRoom(host, { hostName: ana.name, groupTarget: target, header: HEADER, items: ITEMS });
    await finalizing.claim(0, [{ participantId: finalizing.hostParticipantId, ticks: 120_000 }]);
    const { room: finalized } = await (await host.prepareRoomFinalize({
      view: await finalizing.close(), roomKey: finalizing.roomKey, payers: [{ participantIndex: 0, amountCents: ROOM_TOTAL_CENTS }],
    })).send();
    expect(finalized.room.status).toBe("finalized");

    const listed = await rpcDecoded(member.client, "list_open_assignment_rooms", { p_group_id: groupId }, decodeOpenAssignmentRooms);
    expect(listed.map(({ id }) => id)).toEqual([open.roomId]);
  });

  it("lets an existing participant re-enter a ledger-finalized room", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, member] = await Promise.all([ana, bruno].map(createE2eeActor));
    const room = await openActorRoom(host, { hostName: ana.name, groupTarget: { kind: "existing", groupId }, header: HEADER, items: ITEMS });
    const entered = await room.enter(member.client);
    await room.claim(0, [{ participantId: room.hostParticipantId, ticks: 120_000 }]);
    await (await host.prepareRoomFinalize({
      view: await room.close(), roomKey: room.roomKey, payers: [{ participantIndex: 0, amountCents: ROOM_TOTAL_CENTS }],
    })).send();

    const reEntered = await room.enter(member.client);
    expect(reEntered.participantId).toBe(entered.participantId);
    expect(room.snapshot().status).toBe("finalized");
  });
});
