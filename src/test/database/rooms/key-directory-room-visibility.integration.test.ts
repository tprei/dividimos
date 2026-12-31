import { describe, expect, it } from "vitest";
import { decodeDirectoryKeyRows } from "@/keys/infrastructure/key-directory-wire";
import type { E2eeActor } from "@/test/e2ee-actor";
import { prepareHostRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { createE2eeActor, createTestUsers } from "@/test/integration-helpers";
import { joinRoomCall, randomMemberToken, removeParticipantCall, sealedRoomView } from "@/test/room-rpc";

describe.skipIf(!isIntegrationTestReady)("account key directory", () => {
  it("lets a room host read the keys of account joiners holding a live slot in its room", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const [host, joiner, outsider] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    const keysOf = async (reader: E2eeActor, userId: string) =>
      actorRpcValue(await reader.client.rpc("get_account_keys", { p_user_ids: [userId] }), decodeDirectoryKeyRows).map(
        (row) => row.userId,
      );
    const room = await prepareHostRoom(ana, {
      groupTarget: { kind: "new", name: "Jantar" },
      header: {
        title: "Jantar",
        occurredOn: "2026-11-27",
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      items: [
        {
          description: "Pizza",
          quantityMilliunits: 1_000,
          unitPriceCents: 3_000,
          totalPriceCents: 3_000,
          splitMode: "per_unit",
        },
      ],
    });
    await room.send();
    expect(await keysOf(host, bruno.id)).toEqual([]);

    const person = { memberToken: randomMemberToken(), displayName: bruno.name };
    const joined = await sealedRoomView(joinRoomCall(joiner.client, room, person));
    expect(await keysOf(host, bruno.id)).toEqual([bruno.id]);
    expect(await keysOf(outsider, bruno.id)).toEqual([]);
    expect(await keysOf(joiner, ana.id)).toEqual([]);

    const { error } = await removeParticipantCall(host.client, room.roomId, {
      participantId: joined.room.selfParticipantId,
      revision: joined.room.revision,
      joinToken: room.joinToken,
    });
    expect(error).toBeNull();
    expect(await keysOf(host, bruno.id)).toEqual([]);
  });
});
