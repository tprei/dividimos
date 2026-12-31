import { describe, expect, it } from "vitest";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { createE2eeActor, createTestUsers } from "@/test/integration-helpers";
import { decodeLedgerEvents } from "@/conversations/infrastructure/event-wire";
import { decodeAnnounceRoomResult } from "@/rooms/infrastructure/room-wire";
import { readFixtureMetadata } from "@/test/chat-fixture";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { openActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";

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
