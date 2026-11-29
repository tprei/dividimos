import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createGroupWithMembers,
  createTestUsers,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { decodeLedgerEvents } from "@/lib/ledger/decode";
import { decodeAnnounceAssignmentRoomResult } from "@/lib/ledger/decode-assignment-room";
import { decodeGroupLedgerMetadata } from "@/lib/ledger/decode-group-overview";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { openActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";

type Client = SupabaseClient<Database>;

async function rpc<T>(
  client: Client,
  name: keyof Database["public"]["Functions"],
  args: Record<string, unknown>
): Promise<T> {
  const { data, error } = await client.rpc(name, args as never);
  if (error) throw new Error(error.message);
  return data as T;
}

describe.skipIf(!isIntegrationTestReady)(
  "assignment_room_opened event visibility",
  () => {
    let host: TestUser;
    let member: TestUser;
    let memberClient: Client;
    let groupId: string;

    beforeAll(async () => {
      [host, member] = await createTestUsers(2);
      memberClient = authenticateAs(member);
      groupId = await createGroupWithMembers(host, [member], "Grupo eventos");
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
        )
      );
    }

    it("hides the opened event from feeds while ordinary events still appear", async () => {
      await insertRoomOpenedEvent();

      const activity = await rpc<Array<{ kind: string }>>(memberClient, "get_activity", {
        p_before_id: null,
        p_limit: 200,
      });
      expect(activity.some((event) => event.kind === "assignment_room_opened")).toBe(false);
      expect(activity.some((event) => event.kind === "member_invited")).toBe(true);

      const conversation = await rpc<{ events: Array<{ kind: string }> }>(
        memberClient,
        "get_conversation",
        { p_group_id: groupId }
      );
      expect(
        conversation.events.some((event) => event.kind === "assignment_room_opened")
      ).toBe(false);
      expect(conversation.events.some((event) => event.kind === "member_invited")).toBe(true);
    });

    it("advances lastEventId without moving lastActivityAt", async () => {
      interface SnapshotRead {
        snapshot: { lastEventId: number; lastActivityAt: string | null };
      }
      const before = await rpc<SnapshotRead>(memberClient, "get_group_overview", {
        p_group_id: groupId,
      });

      await insertRoomOpenedEvent();

      const after = await rpc<SnapshotRead>(memberClient, "get_group_overview", {
        p_group_id: groupId,
      });
      expect(after.snapshot.lastEventId).toBeGreaterThan(before.snapshot.lastEventId);
      expect(after.snapshot.lastActivityAt).toBe(before.snapshot.lastActivityAt);
    });
  }
);

describe.skipIf(!isIntegrationTestReady)("encrypted assignment_room_opened event visibility", () => {
  it("keeps an announced keyed room out of the ledger activity and the group's activity time", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [host, member] = await Promise.all([ana, bruno].map(createE2eeActor));
    const metadata = async () => actorRpcValue(
      await member.client.rpc("get_group_ledger_metadata", { p_group_id: groupId }), decodeGroupLedgerMetadata,
    );
    const before = await metadata();
    const room = await openActorRoom(host, {
      hostName: ana.name, groupTarget: { kind: "existing", groupId },
      header: { title: "Conta do grupo", occurredOn: "2026-11-27", serviceFeeBasisPoints: 0, fixedFeeCents: 0 },
      items: [{ description: "Pizza", quantityMilliunits: 1_000, unitPriceCents: 4_500, totalPriceCents: 4_500 }],
    });
    const { eventId } = actorRpcValue(
      await host.client.rpc("announce_assignment_room", { p_room_id: room.roomId }), decodeAnnounceAssignmentRoomResult,
    );

    const activity = actorRpcValue(
      await member.client.rpc("get_ledger_activity", { p_before_id: Number.MAX_SAFE_INTEGER }), decodeLedgerEvents,
    );
    expect(activity.some(({ id }) => id === eventId)).toBe(false);
    expect(activity.some(({ kind, groupId: eventGroupId }) => kind === "member_invited" && eventGroupId === groupId)).toBe(true);
    const after = await metadata();
    expect(after.lastEventId).toBe(eventId);
    expect(after.lastEventId).toBeGreaterThan(before.lastEventId);
    expect(after.lastActivityAt).toBe(before.lastActivityAt);
  });
});
