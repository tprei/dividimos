import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sealRoomPerson } from "@/rooms/infrastructure/room-draft-format";
import { decodeSealedRoomView } from "@/rooms/infrastructure/sealed-room-wire";
import { decodeDirectoryKeyRows } from "@/keys/infrastructure/key-directory-wire";
import type { E2eeActor } from "@/test/e2ee-actor";
import { prepareActorKeyedRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { createE2eeActor, createTestUsers } from "@/test/integration-helpers";

describe.skipIf(!isIntegrationTestReady)("account key directory", () => {
  it("lets a room host read the keys of account joiners holding a live slot in its room", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const [host, joiner, outsider] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    const keysOf = async (reader: E2eeActor, userId: string) =>
      actorRpcValue(await reader.client.rpc("get_account_keys", { p_user_ids: [userId] }), decodeDirectoryKeyRows).map(
        (row) => row.userId,
      );
    const room = await prepareActorKeyedRoom(host, {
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
      participants: [{ id: crypto.randomUUID(), displayName: ana.name, userId: ana.id }],
    });
    await room.send();
    expect(await keysOf(host, bruno.id)).toEqual([]);

    const participantId = crypto.randomUUID();
    const person = await sealRoomPerson({
      roomId: room.roomId,
      slotId: participantId,
      key: await importAeadKey(room.roomKey),
      person: { v: 1, displayName: bruno.name, avatarUrl: null },
    });
    const joined = actorRpcValue(
      await joiner.client.rpc("join_assignment_room", {
        p_room_id: room.roomId,
        p_join_token: room.joinToken,
        p_member_token: `armm1_${randomBytes(32).toString("base64url")}`,
        p_participant_id: participantId,
        p_person_ct: toPgBytea(person),
      }),
      decodeSealedRoomView,
    );
    expect(await keysOf(host, bruno.id)).toEqual([bruno.id]);
    expect(await keysOf(outsider, bruno.id)).toEqual([]);
    expect(await keysOf(joiner, ana.id)).toEqual([]);

    const { error } = await host.client.rpc("remove_assignment_room_participant", {
      p_room_id: room.roomId,
      p_participant_id: joined.room.selfParticipantId,
      p_expected_revision: joined.room.revision,
      p_join_token: room.joinToken,
    });
    expect(error).toBeNull();
    expect(await keysOf(host, bruno.id)).toEqual([]);
  });
});
