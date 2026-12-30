import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { decodeLedgerRoomKey } from "@/rooms/infrastructure/room-key-wire";
import { dispatchInOrder, forceLockContentionRace } from "@/test/db-race-barrier";
import type { E2eeActor } from "@/test/e2ee-actor";
import { type ActorRoom, anonymousVisitor, openActorRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import {
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  registerTestKeys,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const BLOB = (bytes: number) => `\\x${"ab".repeat(bytes)}`;

let hostUser: TestUser;
let host: E2eeActor;
let friend: E2eeActor;

function hostedRoom(): Promise<ActorRoom> {
  return openActorRoom(host, {
    hostName: "Ana",
    groupTarget: { kind: "new", name: "Bar" },
    header: { title: "Bar", occurredOn: "2026-12-30", serviceFeeBasisPoints: 0, fixedFeeCents: 0, discountCents: 0 },
    items: [
      {
        description: "Porção",
        quantityMilliunits: 1_000,
        unitPriceCents: 4_200,
        totalPriceCents: 4_200,
        splitMode: "shared",
      },
    ],
  });
}

async function storedKey(roomId: string): Promise<string> {
  return actorRpcValue(await host.client.rpc("get_assignment_room_key", { p_room_id: roomId }), decodeLedgerRoomKey).ct;
}

type PutArgs = { p_room_id: string | null; p_ct: string; p_account_generation: number; p_expected_ct: string | null };

function put(client: SupabaseClient, args: PutArgs) {
  return client.rpc("put_assignment_room_owner_key", args);
}

describe.skipIf(!isIntegrationTestReady)("sealing a hosted room's key again", () => {
  let generation: number;

  beforeAll(async () => {
    const users = await createTestUsers(2);
    [hostUser] = users;
    [host, friend] = await Promise.all(users.map(createE2eeActor));
    generation = await registerTestKeys(hostUser);
  });

  it("replaces the copy the host names, and only that one", async () => {
    const { roomId } = await hostedRoom();
    const first = await storedKey(roomId);
    const args = { p_room_id: roomId, p_ct: BLOB(60), p_account_generation: generation, p_expected_ct: first };

    expect(await expectRpcError(put(host.client, { ...args, p_expected_ct: BLOB(61) }))).toBe("stale_version");
    expect(await storedKey(roomId)).toBe(first);

    expect((await put(host.client, args)).error).toBeNull();
    expect(await storedKey(roomId)).toBe(BLOB(60));
    expect((await put(host.client, args)).error).toBeNull();
    expect(await expectRpcError(put(host.client, { ...args, p_ct: BLOB(62) }))).toBe("stale_version");
  });

  it("leaves the room itself as it was", async () => {
    const room = await hostedRoom();
    const { revision } = room.snapshot();
    const p_expected_ct = await storedKey(room.roomId);
    expect(
      (
        await put(host.client, {
          p_room_id: room.roomId,
          p_ct: BLOB(60),
          p_account_generation: generation,
          p_expected_ct,
        })
      ).error,
    ).toBeNull();

    // The host's next write still names the revision they had seen.
    expect(
      (await host.client.rpc("cancel_assignment_room", { p_room_id: room.roomId, p_expected_revision: revision }))
        .error,
    ).toBeNull();
    expect(
      await expectRpcError(
        put(host.client, {
          p_room_id: room.roomId,
          p_ct: BLOB(62),
          p_account_generation: generation,
          p_expected_ct: BLOB(60),
        }),
      ),
    ).toBe("room_cancelled");
  });

  it("belongs to the host alone", async () => {
    const { roomId } = await hostedRoom();
    const p_expected_ct = await storedKey(roomId);
    const args = { p_room_id: roomId, p_ct: BLOB(60), p_account_generation: 1, p_expected_ct };

    expect(await expectRpcError(put(friend.client, args))).toBe("room_host_required");
    expect(await expectRpcError(put(anonymousVisitor(), args))).toMatch(
      /permission denied for function put_assignment_room_owner_key/,
    );
    expect(await expectRpcError(put(host.client, { ...args, p_room_id: crypto.randomUUID() }))).toBe("room_not_found");
    expect(await storedKey(roomId)).toBe(p_expected_ct);
  });

  it("refuses empty, oversized and incomplete requests", async () => {
    const { roomId } = await hostedRoom();
    const args = {
      p_room_id: roomId,
      p_ct: BLOB(60),
      p_account_generation: generation,
      p_expected_ct: await storedKey(roomId),
    };

    for (const bad of [
      { p_room_id: null },
      { p_ct: BLOB(0) },
      { p_ct: BLOB(257) },
      { p_account_generation: 0 },
      { p_expected_ct: null },
    ]) {
      expect(await expectRpcError(put(host.client, { ...args, ...bad }))).toBe("invalid_argument");
    }
  });

  it("lets only the first of two phones that read the same copy replace it", async () => {
    const { roomId } = await hostedRoom();
    const args = { p_room_id: roomId, p_account_generation: generation, p_expected_ct: await storedKey(roomId) };
    const databaseUrl = process.env.SUPABASE_DB_URL ?? "";

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: "select id from public.assignment_rooms where id = $1 for update",
        lockParams: [roomId],
        queryContains: ["put_assignment_room_owner_key"],
        expectedRacers: 2,
        expectedLockWaiters: 2,
      },
      () =>
        dispatchInOrder({
          databaseUrl,
          queryContains: "put_assignment_room_owner_key",
          first: async () => put(host.client, { ...args, p_ct: BLOB(60) }),
          second: async () => put(host.client, { ...args, p_ct: BLOB(62) }),
        }),
    );

    expect(contention.observed).toBe(true);
    expect(result).toMatchObject([
      { status: "fulfilled", value: { error: null } },
      { status: "fulfilled", value: { error: { message: "stale_version" } } },
    ]);
    expect(await storedKey(roomId)).toBe(BLOB(60));
  });

  it("refuses a key sealed under account keys that were replaced", async () => {
    const { roomId } = await hostedRoom();
    const p_expected_ct = await storedKey(roomId);
    const rotated = await host.client.rpc("register_account_keys", {
      p_identity_public_key: BLOB(32),
      p_encryption_public_key: BLOB(32),
      p_device_label: "Navegador de teste",
    });
    expect(rotated.error).toBeNull();
    const active = await registerTestKeys(hostUser);
    expect(active).toBe(generation + 1);

    const args = { p_room_id: roomId, p_ct: BLOB(60), p_expected_ct };
    expect(await expectRpcError(put(host.client, { ...args, p_account_generation: generation }))).toBe(
      "stale_account_key",
    );
    expect(await storedKey(roomId)).toBe(p_expected_ct);
    expect((await put(host.client, { ...args, p_account_generation: active })).error).toBeNull();
    expect(await storedKey(roomId)).toBe(BLOB(60));
  });
});
