import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/shared/backend/database";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createE2eeActor, createTestUsers, withPg, type TestUser } from "@/test/integration-helpers";
import { decodeLedgerEvents } from "@/conversations/infrastructure/event-wire";
import { decodeAnnounceRoomResult } from "@/rooms/infrastructure/room-wire";
import { readFixtureConversation, readFixtureMetadata } from "@/test/chat-fixture";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { openActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";

type Client = SupabaseClient<Database>;

describe.skipIf(!isIntegrationTestReady)("assignment_room_opened event visibility", () => {
  let host: TestUser;
  let member: TestUser;
  let memberClient: Client;
  let groupId: string;

  beforeAll(async () => {
    [host, member] = await createTestUsers(2);
    memberClient = authenticateAs(member);
    groupId = await createKeyedGroup({ owner: host, accepted: [member], name: "Grupo eventos" });
  });

  async function insertRoomOpenedEvent(): Promise<void> {
    await withPg((client) =>
      client.query(
        "insert into public.group_events (group_id, actor_id, kind, payload) " +
          "values ($1, $2, 'assignment_room_opened', $3::jsonb)",
        [
          groupId,
          host.id,
          JSON.stringify({
            roomId: crypto.randomUUID(),
            title: "Conta do grupo",
            totalCents: 4500,
          }),
        ],
      ),
    );
  }

  it("hides the opened event from feeds while ordinary events still appear", async () => {
    await insertRoomOpenedEvent();

    const activity = actorRpcValue(
      await memberClient.rpc("get_ledger_activity", {
        p_before_id: Number.MAX_SAFE_INTEGER,
        p_limit: 200,
      }),
      decodeLedgerEvents,
    );
    expect(activity.some((event) => event.kind === "assignment_room_opened")).toBe(false);
    expect(activity.some((event) => event.kind === "member_invited")).toBe(true);

    const conversation = await readFixtureConversation(memberClient, groupId);
    expect(conversation.events.some((event) => event.kind === "assignment_room_opened")).toBe(true);
    expect(conversation.events.some((event) => event.kind === "member_invited")).toBe(true);
  });

  it("advances lastEventId without moving lastActivityAt", async () => {
    const before = await readFixtureMetadata(memberClient, groupId);

    await insertRoomOpenedEvent();

    const after = await readFixtureMetadata(memberClient, groupId);
    expect(after.lastEventId).toBeGreaterThan(before.lastEventId);
    expect(after.lastActivityAt).toBe(before.lastActivityAt);
  });
});

describe.skipIf(!isIntegrationTestReady)("encrypted assignment_room_opened event visibility", () => {
  it("keeps an announced keyed room out of the ledger activity and the group's activity time", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, member] = await Promise.all([ana, bruno].map(createE2eeActor));
    const before = await readFixtureMetadata(member.client, groupId);
    const room = await openActorRoom(host, {
      hostName: ana.name,
      groupTarget: { kind: "existing", groupId },
      header: {
        title: "Conta do grupo",
        occurredOn: "2026-11-27",
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      items: [
        {
          description: "Pizza",
          quantityMilliunits: 1_000,
          unitPriceCents: 4_500,
          totalPriceCents: 4_500,
          splitMode: "per_unit",
        },
      ],
    });
    const { eventId } = actorRpcValue(
      await host.client.rpc("announce_assignment_room", { p_room_id: room.roomId }),
      decodeAnnounceRoomResult,
    );

    const activity = actorRpcValue(
      await member.client.rpc("get_ledger_activity", { p_before_id: Number.MAX_SAFE_INTEGER }),
      decodeLedgerEvents,
    );
    expect(activity.some(({ id }) => id === eventId)).toBe(false);
    expect(
      activity.some(({ kind, groupId: eventGroupId }) => kind === "member_invited" && eventGroupId === groupId),
    ).toBe(true);
    const after = await readFixtureMetadata(member.client, groupId);
    expect(after.lastEventId).toBe(eventId);
    expect(after.lastEventId).toBeGreaterThan(before.lastEventId);
    expect(after.lastActivityAt).toBe(before.lastActivityAt);
  });
});
