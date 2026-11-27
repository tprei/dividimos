import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { decodeAssignmentRoomView } from "@/lib/ledger/decode-assignment-room";
import { decodeDirectoryKeyRows } from "@/lib/sync/ledger-wire";
import type { E2eeActor } from "@/test/e2ee-actor";
import { prepareActorKeyedRoom } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createGroup,
  createGroupWithMembers,
  createTestUsers,
  expectRpcError,
  registerTestKeys,
  signInSecondSession,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";

type RpcResult<T> = { data: T | null; error: { message: string } | null };

async function rpcOk<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as RpcResult<T>;
  if (error) {
    throw new Error(`${fn} failed: ${error.message}`);
  }
  return data as T;
}

async function rpcErrorCode(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown>,
): Promise<string> {
  return expectRpcError(Promise.resolve(client.rpc(fn, args)));
}

function serviceClient(): SupabaseClient {
  if (!adminClient) throw new Error("service role key missing");
  return adminClient;
}

function anonClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error("Supabase anon environment missing");
  return createClient(url, anonKey, { auth: { persistSession: false } });
}

const hex = (bytes: number) => `\\x${randomBytes(bytes).toString("hex")}`;

function registerKeys(
  client: SupabaseClient,
  label = "Principal",
): Promise<{ generation: number; deviceId: string }> {
  return rpcOk(client, "register_account_keys", {
    p_identity_public_key: hex(32),
    p_encryption_public_key: hex(32),
    p_endorsement: null,
    p_device_label: label,
  });
}

function storeBackup(
  client: SupabaseClient,
  generation: number,
  digest = hex(32),
): Promise<{ id: string }> {
  return rpcOk(client, "store_account_key_backup", {
    p_generation: generation,
    p_credential_id_digest: digest,
    p_sealed_bundle: hex(64),
  });
}

interface DeviceMark {
  id: string;
  current: boolean;
}

interface KeyRow {
  user_id: string;
  generation: number;
  identity_public_key: string;
  endorsement: string | null;
  superseded_at: string | null;
}

describe.skipIf(!isIntegrationTestReady)("account key directory", () => {
  it("registers a first generation without endorsement and creates a device", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);
    const identity = hex(32);
    const encryption = hex(32);

    const result = await rpcOk<{ generation: number; deviceId: string }>(
      client,
      "register_account_keys",
      {
        p_identity_public_key: identity,
        p_encryption_public_key: encryption,
        p_endorsement: null,
        p_device_label: "  Celular do teste  ",
      },
    );

    expect(result.generation).toBe(1);
    expect(result.deviceId).toBeDefined();

    const rows = await withPg(async (db) => {
      const keys = await db.query<KeyRow>(
        "select user_id, generation, identity_public_key::text, endorsement::text, superseded_at::text " +
          "from public.account_keys where user_id = $1 order by generation",
        [user.id],
      );
      const devices = await db.query<{ label: string; revoked_at: string | null }>(
        "select label, revoked_at::text from public.account_devices where user_id = $1",
        [user.id],
      );
      return { keys: keys.rows, devices: devices.rows };
    });

    expect(rows.keys).toHaveLength(1);
    expect(rows.keys[0]).toMatchObject({
      user_id: user.id,
      generation: 1,
      identity_public_key: identity,
      endorsement: null,
      superseded_at: null,
    });
    expect(rows.devices).toEqual([{ label: "Celular do teste", revoked_at: null }]);
  });

  it("rejects malformed keys and labels with invalid_argument", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await expect(
      rpcErrorCode(client, "register_account_keys", {
        p_identity_public_key: hex(31),
        p_encryption_public_key: hex(32),
        p_endorsement: null,
        p_device_label: "Celular",
      }),
    ).resolves.toBe("invalid_argument");

    await expect(
      rpcErrorCode(client, "register_account_keys", {
        p_identity_public_key: hex(32),
        p_encryption_public_key: hex(32),
        p_endorsement: hex(63),
        p_device_label: "Celular",
      }),
    ).resolves.toBe("invalid_argument");

    await expect(
      rpcErrorCode(client, "register_account_keys", {
        p_identity_public_key: hex(32),
        p_encryption_public_key: hex(32),
        p_endorsement: null,
        p_device_label: "   ",
      }),
    ).resolves.toBe("invalid_argument");

    await expect(
      rpcErrorCode(client, "register_account_keys", {
        p_identity_public_key: hex(32),
        p_encryption_public_key: hex(32),
        p_endorsement: null,
        p_device_label: "a".repeat(61),
      }),
    ).resolves.toBe("invalid_argument");
  });

  it("supersedes the active generation on re-registration and round-trips endorsement", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);
    const endorsement = hex(64);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Primeiro",
    });

    const second = await rpcOk<{ generation: number; deviceId: string }>(
      client,
      "register_account_keys",
      {
        p_identity_public_key: hex(32),
        p_encryption_public_key: hex(32),
        p_endorsement: endorsement,
        p_device_label: "Segundo",
      },
    );
    expect(second.generation).toBe(2);

    const keys = await rpcOk<
      Array<{
        userId: string;
        generation: number;
        identityPublicKey: string;
        encryptionPublicKey: string;
        endorsement: string | null;
        supersededAt: string | null;
      }>
    >(client, "get_account_keys", { p_user_ids: [user.id] });

    expect(keys.map((k) => k.generation)).toEqual([1, 2]);
    expect(keys[0].supersededAt).not.toBeNull();
    expect(keys[1].supersededAt).toBeNull();
    expect(keys[1].endorsement).toBe(endorsement);
    expect(keys[1].identityPublicKey).toMatch(/^\\x[0-9a-f]{64}$/);
    expect(keys[1].encryptionPublicKey).toMatch(/^\\x[0-9a-f]{64}$/);
  });

  it("hides keys of deleted accounts and caps the id list", async () => {
    const [user, other] = await createTestUsers(2);
    const client = authenticateAs(user);
    await createGroup(user, "Grupo compartilhado", [other.id]);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Celular",
    });
    await rpcOk(authenticateAs(other), "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Celular",
    });

    const before = await rpcOk<Array<{ userId: string }>>(client, "get_account_keys", {
      p_user_ids: [user.id, other.id],
    });
    expect(before.map((k) => k.userId).sort()).toEqual([user.id, other.id].sort());

    await withPg((db) =>
      db.query("update public.users set deleted_at = now() where id = $1", [other.id]),
    );

    const keys = await rpcOk<Array<{ userId: string }>>(client, "get_account_keys", {
      p_user_ids: [user.id, other.id],
    });
    expect(keys.map((k) => k.userId)).toEqual([user.id]);

    await expect(
      rpcErrorCode(client, "get_account_keys", {
        p_user_ids: Array.from({ length: 101 }, () => crypto.randomUUID()),
      }),
    ).resolves.toBe("invalid_argument");
  });

  it("omits strangers without a shared group but returns invited group peers", async () => {
    const [user, peer, stranger] = await createTestUsers(3);
    await createGroup(user, "Dupla", [peer.id]);

    for (const account of [user, peer, stranger]) {
      await rpcOk(authenticateAs(account), "register_account_keys", {
        p_identity_public_key: hex(32),
        p_encryption_public_key: hex(32),
        p_endorsement: null,
        p_device_label: "Celular",
      });
    }

    const keys = await rpcOk<Array<{ userId: string }>>(authenticateAs(user), "get_account_keys", {
      p_user_ids: [stranger.id, user.id, peer.id],
    });
    expect(keys.map((k) => k.userId).sort()).toEqual([user.id, peer.id].sort());
  });

  it("lets a room host read the keys of account joiners holding a live slot in its room", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const [host, joiner, outsider] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    const keysOf = async (reader: E2eeActor, userId: string) => actorRpcValue(
      await reader.client.rpc("get_account_keys", { p_user_ids: [userId] }), decodeDirectoryKeyRows,
    ).map((row) => row.userId);
    const room = await prepareActorKeyedRoom(host, {
      groupTarget: { kind: "new", name: "Jantar" },
      header: { title: "Jantar", occurredOn: "2026-11-27", serviceFeeBasisPoints: 0, fixedFeeCents: 0 },
      items: [{ description: "Pizza", quantityMilliunits: 1_000, unitPriceCents: 3_000, totalPriceCents: 3_000 }],
      participants: [{ id: crypto.randomUUID(), displayName: ana.name, userId: ana.id }],
    });
    await room.send();
    expect(await keysOf(host, bruno.id)).toEqual([]);

    const joined = actorRpcValue(await joiner.client.rpc("join_assignment_room", {
      p_room_id: room.roomId, p_join_token: room.joinToken,
      p_member_token: `armm1_${randomBytes(32).toString("base64url")}`, p_display_name: "",
    }), decodeAssignmentRoomView);
    expect(await keysOf(host, bruno.id)).toEqual([bruno.id]);
    expect(await keysOf(outsider, bruno.id)).toEqual([]);
    expect(await keysOf(joiner, ana.id)).toEqual([]);

    const { error } = await host.client.rpc("remove_assignment_room_participant", {
      p_room_id: room.roomId, p_participant_id: joined.room.selfParticipantId,
      p_expected_revision: joined.room.revision, p_join_token: room.joinToken,
    });
    expect(error).toBeNull();
    expect(await keysOf(host, bruno.id)).toEqual([]);
  });

  it("rejects soft-deleted callers with account_deleted", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Celular",
    });

    await withPg((db) =>
      db.query("update public.users set deleted_at = now() where id = $1", [user.id]),
    );

    await expect(
      rpcErrorCode(client, "get_account_keys", { p_user_ids: [user.id] }),
    ).resolves.toBe("account_deleted");
  });

  it("serializes concurrent registrations into successive generations", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    const register = () =>
      rpcOk<{ generation: number; deviceId: string }>(client, "register_account_keys", {
        p_identity_public_key: hex(32),
        p_encryption_public_key: hex(32),
        p_endorsement: null,
        p_device_label: "Concorrente",
      });
    const results = await Promise.all([register(), register()]);
    expect(results.map((r) => r.generation).sort()).toEqual([1, 2]);

    const state = await withPg(async (db) => {
      const keys = await db.query<{ generation: number; superseded_at: string | null }>(
        "select generation, superseded_at::text from public.account_keys where user_id = $1 order by generation",
        [user.id],
      );
      const devices = await db.query(
        "select 1 from public.account_devices where user_id = $1",
        [user.id],
      );
      return { keys: keys.rows, deviceCount: devices.rowCount };
    });

    expect(state.keys.map((k) => k.generation)).toEqual([1, 2]);
    expect(state.keys[0].superseded_at).not.toBeNull();
    expect(state.keys[1].superseded_at).toBeNull();
    expect(state.deviceCount).toBe(1);
  });
});

describe.skipIf(!isIntegrationTestReady)("account devices", () => {
  it("requires an active key to register a device and lists own devices", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await expect(
      rpcErrorCode(client, "register_device", { p_label: "Celular" }),
    ).resolves.toBe("no_account_keys");

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Primeiro",
    });
    const second = await signInSecondSession(user);
    const secondDevice = await rpcOk<{ deviceId: string }>(second, "register_device", {
      p_label: "Segundo",
    });

    const devices = await rpcOk<
      Array<{ id: string; label: string; lastSeenAt: string | null; revokedAt: string | null }>
    >(client, "list_my_devices", {});
    expect(devices.map((d) => d.label)).toEqual(["Primeiro", "Segundo"]);
    expect(devices.every((d) => d.lastSeenAt === null && d.revokedAt === null)).toBe(true);

    await rpcOk(second, "touch_device", { p_device_id: secondDevice.deviceId });
    const afterTouch = await rpcOk<Array<{ id: string; lastSeenAt: string | null }>>(
      second,
      "list_my_devices",
      {},
    );
    expect(afterTouch.find((d) => d.id === secondDevice.deviceId)?.lastSeenAt).not.toBeNull();

    await expect(
      rpcErrorCode(client, "touch_device", { p_device_id: secondDevice.deviceId }),
    ).resolves.toBe("device_not_found");
  });

  it("marks only the calling session's live row as current and never lists other accounts", async () => {
    const [user, outsider] = await createTestUsers(2);
    const first = authenticateAs(user);
    const outsiderClient = authenticateAs(outsider);
    const firstDevice = (await registerKeys(first, "Primeiro")).deviceId;
    const outsiderDevice = (await registerKeys(outsiderClient, "De fora")).deviceId;
    const second = await signInSecondSession(user);
    const secondDevice = (
      await rpcOk<{ deviceId: string }>(second, "register_device", { p_label: "Segundo" })
    ).deviceId;
    const unregistered = await signInSecondSession(user);

    const marks = async (client: SupabaseClient) =>
      (await rpcOk<DeviceMark[]>(client, "list_my_devices", {})).map((d) => [d.id, d.current]);
    expect(await marks(first)).toEqual([[firstDevice, true], [secondDevice, false]]);
    expect(await marks(second)).toEqual([[firstDevice, false], [secondDevice, true]]);
    expect(await marks(unregistered)).toEqual([[firstDevice, false], [secondDevice, false]]);
    expect(await marks(outsiderClient)).toEqual([[outsiderDevice, true]]);
    const [row] = await rpcOk<Array<Record<string, unknown>>>(first, "list_my_devices", {});
    expect(Object.keys(row).sort()).toEqual(
      ["createdAt", "current", "id", "label", "lastSeenAt", "revokedAt"],
    );
    await expect(
      expectRpcError(anonClient().rpc("list_my_devices", {})),
    ).resolves.toMatch(/permission denied/);

    const claimless = await withPg(async (db) => {
      await db.query("begin");
      try {
        await db.query("set local role authenticated");
        await db.query("select set_config('request.jwt.claims', $1, true)", [
          JSON.stringify({ sub: user.id, role: "authenticated" }),
        ]);
        const listed = await db.query<{ devices: DeviceMark[] }>(
          "select public.list_my_devices() as devices",
        );
        return listed.rows[0].devices.map((d) => [d.id, d.current]);
      } finally {
        await db.query("rollback");
      }
    });
    expect(claimless).toEqual([[firstDevice, false], [secondDevice, false]]);

    await withPg((db) =>
      db.query("update public.account_devices set revoked_at = now() where id = $1", [firstDevice]),
    );
    expect(await marks(first)).toEqual([[firstDevice, false], [secondDevice, false]]);
  });

  it("registers the calling session again at the cap and refuses a novel session", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);
    const { deviceId } = await registerKeys(client);

    await withPg((db) =>
      db.query(
        "insert into public.account_devices (user_id, label) " +
          "select $1, 'Semente ' || g from generate_series(1, 19) g",
        [user.id],
      ),
    );

    await expect(
      rpcOk(client, "register_device", { p_label: "  Renomeado  " }),
    ).resolves.toEqual({ deviceId });
    await expect(
      rpcErrorCode(client, "register_device", { p_label: "a".repeat(61) }),
    ).resolves.toBe("invalid_argument");
    const novel = await signInSecondSession(user);
    await expect(
      rpcErrorCode(novel, "register_device", { p_label: "Vigésimo primeiro" }),
    ).resolves.toBe("too_many_devices");
    await expect(
      expectRpcError(anonClient().rpc("register_device", { p_label: "Sem conta" })),
    ).resolves.toMatch(/permission denied/);

    const devices = await withPg((db) =>
      db.query<{ id: string; label: string }>(
        "select id::text, label from public.account_devices " +
          "where user_id = $1 and session_id is not null",
        [user.id],
      ),
    );
    expect(devices.rows).toEqual([{ id: deviceId, label: "Renomeado" }]);
    const total = await withPg((db) =>
      db.query("select 1 from public.account_devices where user_id = $1", [user.id]),
    );
    expect(total.rowCount).toBe(20);
  });

  it("refuses to revoke the device of the current session", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);
    const device = await rpcOk<{ deviceId: string }>(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Sessão atual",
    });

    await expect(
      rpcErrorCode(client, "revoke_device", {
        p_device_id: device.deviceId,
        p_identity_public_key: hex(32),
        p_encryption_public_key: hex(32),
        p_endorsement: hex(64),
        p_expected_generation: 1,
      }),
    ).resolves.toBe("invalid_operation");

    const row = await withPg(async (db) =>
      db.query<{ revoked_at: string | null }>(
        "select revoked_at::text from public.account_devices where id = $1",
        [device.deviceId],
      ),
    );
    expect(row.rows[0].revoked_at).toBeNull();
  });

  it("revokes another session's device and deletes that auth session", async () => {
    const user = (await createTestUsers(1))[0];
    const first = authenticateAs(user);

    await rpcOk(first, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Sessão original",
    });

    const second = await signInSecondSession(user);
    const device = await rpcOk<{ deviceId: string }>(second, "register_device", {
      p_label: "Sessão nova",
    });

    const deviceRows = await withPg(async (db) =>
      db.query<{ id: string; session_id: string | null }>(
        "select id::text, session_id::text from public.account_devices where user_id = $1 order by created_at",
        [user.id],
      ),
    );
    const secondSession = deviceRows.rows.find((d) => d.id === device.deviceId)?.session_id;
    if (!secondSession) throw new Error("device row has no session id");
    const firstSession = deviceRows.rows.find((d) => d.id !== device.deviceId)?.session_id;
    expect(secondSession).not.toEqual(firstSession);

    const maxGeneration = await withPg((db) =>
      db.query<{ max: number }>(
        "select coalesce(max(generation), 0)::int as max from public.account_keys where user_id = $1",
        [user.id],
      ),
    );

    const live = await withPg(async (db) =>
      db.query("select 1 from auth.sessions where id = $1", [secondSession]),
    );
    expect(live.rowCount).toBe(1);

    await rpcOk(first, "revoke_device", {
      p_device_id: device.deviceId,
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: hex(64),
      p_expected_generation: maxGeneration.rows[0].max,
    });
    await rpcOk(first, "revoke_device", {
      p_device_id: device.deviceId,
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: hex(64),
      p_expected_generation: maxGeneration.rows[0].max,
    });

    const after = await withPg(async (db) => {
      const session = await db.query("select 1 from auth.sessions where id = $1", [secondSession]);
      const row = await db.query<{ revoked_at: string | null }>(
        "select revoked_at::text from public.account_devices where id = $1",
        [device.deviceId],
      );
      return { sessionCount: session.rowCount, revokedAt: row.rows[0].revoked_at };
    });
    expect(after.sessionCount).toBe(0);
    expect(after.revokedAt).not.toBeNull();

    const activeKeys = await withPg((db) =>
      db.query<{ generation: number; endorsement: string | null; superseded_at: string | null }>(
        "select generation, endorsement::text, superseded_at::text from public.account_keys " +
          "where user_id = $1 and superseded_at is null",
        [user.id],
      ),
    );
    expect(activeKeys.rows).toHaveLength(1);
    expect(activeKeys.rows[0].generation).toBe(maxGeneration.rows[0].max + 1);
    expect(activeKeys.rows[0].superseded_at).toBeNull();
    expect(activeKeys.rows[0].endorsement).not.toBeNull();
  });

  it("rejects a revoked session's token with session_revoked", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Sessão original",
    });

    const second = await signInSecondSession(user);
    const device = await rpcOk<{ deviceId: string }>(second, "register_device", {
      p_label: "Sessão nova",
    });

    await rpcOk(client, "revoke_device", {
      p_device_id: device.deviceId,
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: hex(64),
      p_expected_generation: 1,
    });

    await expect(
      rpcErrorCode(second, "get_account_keys", { p_user_ids: [user.id] }),
    ).resolves.toBe("session_revoked");
  });

  it("refuses to touch or list another user's devices", async () => {
    const [user, stranger] = await createTestUsers(2);
    const userClient = authenticateAs(user);
    const deviceId = (
      await rpcOk<{ generation: number; deviceId: string }>(userClient, "register_account_keys", {
        p_identity_public_key: hex(32),
        p_encryption_public_key: hex(32),
        p_endorsement: null,
        p_device_label: "Celular",
      })
    ).deviceId;

    const strangerClient = authenticateAs(stranger);
    await expect(
      rpcErrorCode(strangerClient, "touch_device", { p_device_id: deviceId }),
    ).resolves.toBe("device_not_found");
    expect(await rpcOk(strangerClient, "list_my_devices", {})).toEqual([]);
  });
});

describe.skipIf(!isIntegrationTestReady)("device approval", () => {
  it("runs the commit-then-reveal lifecycle in order and delivers the bundle once", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await expect(
      rpcErrorCode(client, "create_device_approval_request", {
        p_device_label: "Novo aparelho",
        p_commitment: hex(32),
      }),
    ).resolves.toBe("no_account_keys");

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Principal",
    });

    const commitment = hex(32);
    const request = await rpcOk<{ requestId: string; expiresAt: string }>(
      client,
      "create_device_approval_request",
      { p_device_label: "Novo aparelho", p_commitment: commitment },
    );
    expect(request.requestId).toBeDefined();

    expect(
      await rpcOk<{ status: string; approverNonce: string | null }>(client, "get_device_approval", {
        p_request_id: request.requestId,
      }),
    ).toEqual({ status: "awaiting_approver", approverNonce: null });

    const approverNonce = hex(32);
    await rpcOk(client, "respond_device_approval", {
      p_request_id: request.requestId,
      p_approver_nonce: approverNonce,
    });

    expect(
      await rpcOk<{ status: string; approverNonce: string | null }>(client, "get_device_approval", {
        p_request_id: request.requestId,
      }),
    ).toEqual({ status: "awaiting_reveal", approverNonce });

    const ephemeralPublicKey = hex(32);
    const requesterNonce = hex(32);
    await rpcOk(client, "reveal_device_approval", {
      p_request_id: request.requestId,
      p_ephemeral_public_key: ephemeralPublicKey,
      p_requester_nonce: requesterNonce,
    });

    expect(
      await rpcOk<{ status: string; approverNonce: string | null }>(client, "get_device_approval", {
        p_request_id: request.requestId,
      }),
    ).toEqual({ status: "awaiting_bundle", approverNonce });

    const listed = await rpcOk<
      Array<{
        id: string;
        deviceLabel: string;
        commitment: string;
        approverNonce: string | null;
        ephemeralPublicKey: string | null;
        requesterNonce: string | null;
        createdAt: string;
        expiresAt: string;
      }>
    >(client, "list_device_approval_requests", {});
    expect(listed).toEqual([
      {
        id: request.requestId,
        deviceLabel: "Novo aparelho",
        commitment,
        approverNonce,
        ephemeralPublicKey,
        requesterNonce,
        createdAt: expect.any(String),
        expiresAt: expect.any(String),
      },
    ]);

    const bundle = hex(512);
    await rpcOk(client, "fulfill_device_approval", {
      p_request_id: request.requestId,
      p_sealed_bundle: bundle,
    });

    expect(
      await rpcOk<{ status: string; approverNonce: string | null }>(client, "get_device_approval", {
        p_request_id: request.requestId,
      }),
    ).toEqual({ status: "approved", approverNonce });
    expect(await rpcOk(client, "list_device_approval_requests", {})).toEqual([]);

    const consumed = await rpcOk<{ status: string; sealedBundle: string | null }>(
      client,
      "consume_device_approval",
      { p_request_id: request.requestId },
    );
    expect(consumed).toEqual({ status: "approved", sealedBundle: bundle });

    await withPg(async (db) => {
      const row = await db.query<{
        consumed_at: string | null;
        sealed_bundle: string | null;
        approved_at: string | null;
        commitment: string;
        approver_nonce: string;
        ephemeral_public_key: string;
        requester_nonce: string;
      }>(
        "select consumed_at::text, sealed_bundle::text, approved_at::text, commitment::text, " +
          "approver_nonce::text, ephemeral_public_key::text, requester_nonce::text " +
          "from public.device_approval_requests where id = $1",
        [request.requestId],
      );
      expect(row.rows[0]).toMatchObject({
        commitment,
        approver_nonce: approverNonce,
        ephemeral_public_key: ephemeralPublicKey,
        requester_nonce: requesterNonce,
        approved_at: expect.any(String),
        consumed_at: expect.any(String),
        sealed_bundle: null,
      });
    });

    expect(
      await rpcOk<{ status: string; sealedBundle: string | null }>(
        client,
        "consume_device_approval",
        { p_request_id: request.requestId },
      ),
    ).toEqual({ status: "consumed", sealedBundle: null });
  });

  it("rejects out-of-order steps and replays", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Principal",
    });

    const request = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
      p_device_label: "Fora de ordem",
      p_commitment: hex(32),
    });

    await expect(
      rpcErrorCode(client, "reveal_device_approval", {
        p_request_id: request.requestId,
        p_ephemeral_public_key: hex(32),
        p_requester_nonce: hex(32),
      }),
    ).resolves.toBe("invalid_operation");

    await expect(
      rpcErrorCode(client, "fulfill_device_approval", {
        p_request_id: request.requestId,
        p_sealed_bundle: hex(32),
      }),
    ).resolves.toBe("invalid_operation");

    await rpcOk(client, "respond_device_approval", {
      p_request_id: request.requestId,
      p_approver_nonce: hex(32),
    });

    await expect(
      rpcErrorCode(client, "respond_device_approval", {
        p_request_id: request.requestId,
        p_approver_nonce: hex(32),
      }),
    ).resolves.toBe("invalid_operation");

    await rpcOk(client, "reveal_device_approval", {
      p_request_id: request.requestId,
      p_ephemeral_public_key: hex(32),
      p_requester_nonce: hex(32),
    });

    await expect(
      rpcErrorCode(client, "reveal_device_approval", {
        p_request_id: request.requestId,
        p_ephemeral_public_key: hex(32),
        p_requester_nonce: hex(32),
      }),
    ).resolves.toBe("invalid_operation");

    await rpcOk(client, "fulfill_device_approval", {
      p_request_id: request.requestId,
      p_sealed_bundle: hex(64),
    });

    await expect(
      rpcErrorCode(client, "fulfill_device_approval", {
        p_request_id: request.requestId,
        p_sealed_bundle: hex(16),
      }),
    ).resolves.toBe("request_obsolete");
  });

  it("expires stale requests and isolates every step to the owner", async () => {
    const [user, stranger] = await createTestUsers(2);
    const client = authenticateAs(user);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Principal",
    });

    const request = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
      p_device_label: "Lento",
      p_commitment: hex(32),
    });

    const strangerClient = authenticateAs(stranger);
    await expect(
      rpcErrorCode(strangerClient, "get_device_approval", { p_request_id: request.requestId }),
    ).resolves.toBe("request_not_found");
    await expect(
      rpcErrorCode(strangerClient, "respond_device_approval", {
        p_request_id: request.requestId,
        p_approver_nonce: hex(32),
      }),
    ).resolves.toBe("request_not_found");
    await expect(
      rpcErrorCode(strangerClient, "reveal_device_approval", {
        p_request_id: request.requestId,
        p_ephemeral_public_key: hex(32),
        p_requester_nonce: hex(32),
      }),
    ).resolves.toBe("request_not_found");
    await expect(
      rpcErrorCode(strangerClient, "fulfill_device_approval", {
        p_request_id: request.requestId,
        p_sealed_bundle: hex(32),
      }),
    ).resolves.toBe("request_not_found");
    await expect(
      rpcErrorCode(strangerClient, "consume_device_approval", {
        p_request_id: request.requestId,
      }),
    ).resolves.toBe("request_not_found");
    expect(await rpcOk(strangerClient, "list_device_approval_requests", {})).toEqual([]);

    await rpcOk(client, "respond_device_approval", {
      p_request_id: request.requestId,
      p_approver_nonce: hex(32),
    });
    await rpcOk(client, "reveal_device_approval", {
      p_request_id: request.requestId,
      p_ephemeral_public_key: hex(32),
      p_requester_nonce: hex(32),
    });
    const bundle = hex(256);
    await rpcOk(client, "fulfill_device_approval", {
      p_request_id: request.requestId,
      p_sealed_bundle: bundle,
    });

    await withPg((db) =>
      db.query(
        "update public.device_approval_requests set expires_at = now() - interval '1 minute' where id = $1",
        [request.requestId],
      ),
    );

    expect(await rpcOk(client, "list_device_approval_requests", {})).toEqual([]);
    expect(
      await rpcOk<{ status: string; approverNonce: string | null }>(client, "get_device_approval", {
        p_request_id: request.requestId,
      }),
    ).toEqual({ status: "expired", approverNonce: expect.stringMatching(/^\\x/) });
    await expect(
      rpcErrorCode(client, "respond_device_approval", {
        p_request_id: request.requestId,
        p_approver_nonce: hex(32),
      }),
    ).resolves.toBe("request_obsolete");
    await expect(
      rpcErrorCode(client, "reveal_device_approval", {
        p_request_id: request.requestId,
        p_ephemeral_public_key: hex(32),
        p_requester_nonce: hex(32),
      }),
    ).resolves.toBe("request_obsolete");
    await expect(
      rpcErrorCode(client, "fulfill_device_approval", {
        p_request_id: request.requestId,
        p_sealed_bundle: hex(32),
      }),
    ).resolves.toBe("request_obsolete");
    expect(
      await rpcOk<{ status: string; sealedBundle: string | null }>(
        client,
        "consume_device_approval",
        { p_request_id: request.requestId },
      ),
    ).toEqual({ status: "expired", sealedBundle: null });

    await withPg(async (db) => {
      const row = await db.query<{
        sealed_bundle: string | null;
        consumed_at: string | null;
        approved_at: string | null;
      }>(
        "select sealed_bundle::text, consumed_at::text, approved_at::text " +
          "from public.device_approval_requests where id = $1",
        [request.requestId],
      );
      expect(row.rows[0]).toEqual({
        sealed_bundle: null,
        consumed_at: null,
        approved_at: expect.any(String),
      });
    });
  });

  it("purges expired requests when the owner creates a new one", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Principal",
    });

    const stale = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
      p_device_label: "Vencido",
      p_commitment: hex(32),
    });
    await withPg((db) =>
      db.query(
        "update public.device_approval_requests set expires_at = now() - interval '1 minute' where id = $1",
        [stale.requestId],
      ),
    );

    const fresh = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
      p_device_label: "Novo",
      p_commitment: hex(32),
    });

    const rows = await withPg(async (db) =>
      db.query<{ id: string }>(
        "select id::text from public.device_approval_requests where user_id = $1",
        [user.id],
      ),
    );
    expect(rows.rows.map((r) => r.id)).toEqual([fresh.requestId]);
  });

  it("delivers the sealed bundle to exactly one of two concurrent consumes", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Principal",
    });

    const request = await rpcOk<{ requestId: string }>(client, "create_device_approval_request", {
      p_device_label: "Corrida",
      p_commitment: hex(32),
    });
    await rpcOk(client, "respond_device_approval", {
      p_request_id: request.requestId,
      p_approver_nonce: hex(32),
    });
    await rpcOk(client, "reveal_device_approval", {
      p_request_id: request.requestId,
      p_ephemeral_public_key: hex(32),
      p_requester_nonce: hex(32),
    });
    const bundle = hex(512);
    await rpcOk(client, "fulfill_device_approval", {
      p_request_id: request.requestId,
      p_sealed_bundle: bundle,
    });

    const consume = () =>
      rpcOk<{ status: string; sealedBundle: string | null }>(client, "consume_device_approval", {
        p_request_id: request.requestId,
      });
    const outcomes = await Promise.all([consume(), consume()]);

    expect(outcomes.filter((o) => o.status === "approved")).toEqual([
      { status: "approved", sealedBundle: bundle },
    ]);
    expect(outcomes.filter((o) => o.status === "consumed")).toEqual([
      { status: "consumed", sealedBundle: null },
    ]);
  });
});

describe.skipIf(!isIntegrationTestReady)("account key backups", () => {
  it("upserts, lists and deletes backups isolated per user", async () => {
    const [user, other] = await createTestUsers(2);
    const client = authenticateAs(user);

    await expect(
      rpcErrorCode(client, "store_account_key_backup", {
        p_generation: 1,
        p_credential_id_digest: hex(32),
        p_sealed_bundle: hex(64),
      }),
    ).resolves.toBe("no_account_keys");

    const generation = (
      await rpcOk<{ generation: number }>(client, "register_account_keys", {
        p_identity_public_key: hex(32),
        p_encryption_public_key: hex(32),
        p_endorsement: null,
        p_device_label: "Principal",
      })
    ).generation;

    const digest = hex(32);
    const bundle = hex(1024);
    const first = await rpcOk<{ id: string }>(client, "store_account_key_backup", {
      p_generation: generation,
      p_credential_id_digest: digest,
      p_sealed_bundle: bundle,
    });

    await expect(
      rpcErrorCode(client, "store_account_key_backup", {
        p_generation: generation + 5,
        p_credential_id_digest: hex(32),
        p_sealed_bundle: hex(16),
      }),
    ).resolves.toBe("invalid_argument");

    const updatedBundle = hex(32);
    const upserted = await rpcOk<{ id: string }>(client, "store_account_key_backup", {
      p_generation: generation,
      p_credential_id_digest: digest,
      p_sealed_bundle: updatedBundle,
    });
    expect(upserted.id).toBe(first.id);

    const second = await rpcOk<{ id: string }>(client, "store_account_key_backup", {
      p_generation: generation,
      p_credential_id_digest: hex(32),
      p_sealed_bundle: hex(16),
    });

    const listed = await rpcOk<
      Array<{ id: string; generation: number; credentialIdDigest: string; sealedBundle: string }>
    >(client, "list_account_key_backups", {});
    expect(listed).toEqual([
      {
        id: first.id,
        generation,
        credentialIdDigest: digest,
        sealedBundle: updatedBundle,
        createdAt: expect.any(String),
      },
      {
        id: second.id,
        generation,
        credentialIdDigest: expect.stringMatching(/^\\x/),
        sealedBundle: expect.stringMatching(/^\\x/),
        createdAt: expect.any(String),
      },
    ]);

    const otherClient = authenticateAs(other);
    expect(await rpcOk(otherClient, "list_account_key_backups", {})).toEqual([]);
    await expect(
      rpcErrorCode(otherClient, "delete_account_key_backup", { p_id: first.id }),
    ).resolves.toBe("backup_not_found");

    await rpcOk(client, "delete_account_key_backup", { p_id: first.id });
    expect(
      (await rpcOk<Array<{ id: string }>>(client, "list_account_key_backups", {})).map(
        (b) => b.id,
      ),
    ).toEqual([second.id]);
    await expect(
      rpcErrorCode(client, "delete_account_key_backup", { p_id: first.id }),
    ).resolves.toBe("backup_not_found");
  });

  it("drops superseded backups before the cap so a fresh generation can back up", async () => {
    const [user, other] = await createTestUsers(2);
    const client = authenticateAs(user);
    const otherClient = authenticateAs(other);
    const otherBackup = await storeBackup(otherClient, (await registerKeys(otherClient)).generation);
    await registerKeys(otherClient);

    const first = (await registerKeys(client)).generation;
    const digests = Array.from({ length: 10 }, () => hex(32));
    for (const digest of digests) await storeBackup(client, first, digest);
    const full = await rpcOk<Array<{ id: string }>>(client, "list_account_key_backups", {});
    await expect(
      rpcErrorCode(client, "store_account_key_backup", {
        p_generation: first,
        p_credential_id_digest: hex(32),
        p_sealed_bundle: hex(64),
      }),
    ).resolves.toBe("too_many_backups");
    expect(await rpcOk(client, "list_account_key_backups", {})).toEqual(full);
    expect((await storeBackup(client, first, digests[0])).id).toBe(full[0].id);

    const second = (await registerKeys(client)).generation;
    const fresh = await storeBackup(client, second);

    const rows = await withPg((db) =>
      db.query<{ id: string; user_id: string; generation: number }>(
        "select id::text, user_id::text, generation from public.account_key_backups " +
          "where user_id = any($1::uuid[])",
        [[user.id, other.id]],
      ),
    );
    expect(rows.rows.filter((row) => row.user_id === user.id)).toEqual([
      { id: fresh.id, user_id: user.id, generation: second },
    ]);
    expect(rows.rows.filter((row) => row.user_id === other.id)).toEqual([
      { id: otherBackup.id, user_id: other.id, generation: 1 },
    ]);
  });

  it("rejects bad generations, lengths and callers without deleting superseded backups", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);
    const superseded = await storeBackup(client, (await registerKeys(client)).generation);
    const active = (await registerKeys(client)).generation;

    const cases: Array<[number | null, string, string]> = [
      [active - 1, hex(32), hex(64)],
      [active + 1, hex(32), hex(64)],
      [0, hex(32), hex(64)],
      [null, hex(32), hex(64)],
      [active, hex(31), hex(64)],
      [active, hex(32), "\\x"],
      [active, hex(32), hex(1025)],
    ];
    for (const [generation, digest, bundle] of cases) {
      await expect(
        rpcErrorCode(client, "store_account_key_backup", {
          p_generation: generation,
          p_credential_id_digest: digest,
          p_sealed_bundle: bundle,
        }),
      ).resolves.toBe("invalid_argument");
    }
    await expect(
      expectRpcError(
        anonClient().rpc("store_account_key_backup", {
          p_generation: active,
          p_credential_id_digest: hex(32),
          p_sealed_bundle: hex(64),
        }),
      ),
    ).resolves.toMatch(/permission denied/);

    const rows = await withPg((db) =>
      db.query<{ id: string }>(
        "select id::text from public.account_key_backups where user_id = $1",
        [user.id],
      ),
    );
    expect(rows.rows).toEqual([{ id: superseded.id }]);
  });
});

describe.skipIf(!isIntegrationTestReady)("delete_account key material purge", () => {
  it("removes private key material, keeps public generations and flags keyringed groups for rotation", async () => {
    const [user, member] = await createTestUsers(2);
    const client = authenticateAs(user);

    const keyringedGroupId = await createGroupWithMembers(user, [member]);
    const invitedGroupId = (await createGroup(member, "Só convite", [user.id])).groupId;

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Principal",
    });
    const device = await rpcOk<{ deviceId: string }>(client, "register_device", {
      p_label: "Secundário",
    });
    const backup = await rpcOk<{ id: string }>(client, "store_account_key_backup", {
      p_generation: 1,
      p_credential_id_digest: hex(32),
      p_sealed_bundle: hex(64),
    });
    await rpcOk(client, "create_device_approval_request", {
      p_device_label: "Novo",
      p_commitment: hex(32),
    });

    await withPg(async (db) => {
      for (const groupId of [keyringedGroupId, invitedGroupId]) {
        await db.query(
          "insert into public.group_epochs (group_id, epoch, created_by) values ($1, 1, $2)",
          [groupId, user.id],
        );
        await db.query("update public.groups set current_epoch = 1 where id = $1", [groupId]);
        await db.query(
          "insert into public.keyring_wraps (group_id, epoch, recipient_id, recipient_generation, sealed, created_by) " +
            "values ($1, 1, $2, 1, $3, $2)",
          [groupId, user.id, hex(32)],
        );
      }
    });

    await rpcOk(client, "register_account_keys", {
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: null,
      p_device_label: "Segunda geração",
    });

    const purge = await rpcOk<{ userId: string }>(
      serviceClient(),
      "delete_account",
      { p_user_id: user.id },
    );
    expect(purge.userId).toBe(user.id);

    const state = await withPg(async (db) => {
      const counts = await db.query<{
        keys: string;
        devices: string;
        backups: string;
        approvals: string;
        wraps: string;
      }>(
        "select " +
          "(select count(*)::text from public.account_keys where user_id = $1) as keys, " +
          "(select count(*)::text from public.account_devices where user_id = $1) as devices, " +
          "(select count(*)::text from public.account_key_backups where user_id = $1) as backups, " +
          "(select count(*)::text from public.device_approval_requests where user_id = $1) as approvals, " +
          "(select count(*)::text from public.keyring_wraps where recipient_id = $1) as wraps",
        [user.id],
      );
      const groups = await db.query<{ id: string; rotation_required_at: string | null }>(
        "select id, rotation_required_at::text from public.groups where id = any($1::uuid[]) order by id",
        [[invitedGroupId, keyringedGroupId]],
      );
      return { counts: counts.rows[0], groups: groups.rows };
    });

    expect(state.counts).toEqual({
      keys: "2",
      devices: "0",
      backups: "0",
      approvals: "0",
      wraps: "0",
    });
    const flags = new Map(
      state.groups.map((g: { id: string; rotation_required_at: string | null }) => [
        g.id,
        g.rotation_required_at,
      ]),
    );
    expect(flags.get(invitedGroupId)).toEqual(expect.any(String));
    expect(flags.get(keyringedGroupId)).toEqual(expect.any(String));

    // Derived state no longer references the departed account: the surviving
    // accepted member sees the keyring without the deleted user as pending.
    const peerClient = authenticateAs(member);
    const keyringState = await rpcOk<{
      members: Array<{ userId: string }>;
      pending: Array<{ userId: string }>;
    }>(peerClient, "get_group_keyring_state", { p_group_id: keyringedGroupId });
    expect(keyringState.members.map((m) => m.userId)).toEqual([member.id]);
    expect(keyringState.pending).toEqual([]);
    const myState = await rpcOk<{
      groups: Array<{ groupId: string; rotationRequiredAt: string | null }>;
      pending: Array<{ userId: string }>;
    }>(peerClient, "get_my_keyring_state", {});
    expect(
      myState.groups.map((g) => [g.groupId, g.rotationRequiredAt !== null]).sort(),
    ).toEqual(
      [
        [invitedGroupId, true],
        [keyringedGroupId, true],
      ].sort(),
    );
    expect(myState.pending).toEqual([]);

    const devicesGone = await withPg((db) =>
      db.query("select 1 from public.account_devices where id = $1", [device.deviceId]),
    );
    const backupsGone = await withPg((db) =>
      db.query("select 1 from public.account_key_backups where id = $1", [backup.id]),
    );
    expect(devicesGone.rowCount).toBe(0);
    expect(backupsGone.rowCount).toBe(0);
  });
});

type DirectoryKey = { userId: string; generation: number };

async function visibleKeys(
  caller: TestUser,
  userIds: string[],
): Promise<Array<[string, number]>> {
  const rows = await rpcOk<DirectoryKey[]>(authenticateAs(caller), "get_account_keys", {
    p_user_ids: userIds,
  });
  return rows.map((row): [string, number] => [row.userId, row.generation]);
}

async function departGroup(groupId: string, userId: string): Promise<void> {
  await withPg((db) =>
    db.query("delete from public.group_members where group_id = $1 and user_id = $2", [
      groupId,
      userId,
    ]),
  );
}

async function insertExpenseVersion(
  groupId: string,
  authorId: string,
  seq: number,
): Promise<void> {
  const expenseId = crypto.randomUUID();
  await withPg(async (db) => {
    await db.query(
      "insert into public.ledger_expenses " +
        "(id, client_id, group_id, creator_id, status, current_version_no) " +
        "values ($1, $2, $3, $4, 'active', 1)",
      [expenseId, crypto.randomUUID(), groupId, authorId],
    );
    await db.query(
      "insert into public.ledger_expense_versions " +
        "(expense_id, version_no, group_id, seq, author_id, author_generation, epoch, " +
        "schema_version, lifecycle, participant_user_ids, money_ct, content_ct, prev_hash, " +
        "signature, version_hash) " +
        "values ($1, 1, $2, $3, $4, 1, 1, 1, 'active', $5::uuid[], $6, $7, $8, $9, $10)",
      [
        expenseId,
        groupId,
        seq,
        authorId,
        [authorId],
        hex(16),
        hex(32),
        hex(32),
        hex(64),
        hex(32),
      ],
    );
  });
}

async function insertSettlement(
  groupId: string,
  seq: number,
  authorId: string,
  payeeId: string,
): Promise<string> {
  const settlementId = crypto.randomUUID();
  await withPg((db) =>
    db.query(
      "insert into public.ledger_settlements " +
        "(id, operation_id, group_id, seq, from_kind, from_id, to_user_id, author_id, " +
        "author_generation, epoch, schema_version, money_ct, signature, allow_overpay) " +
        "values ($1, $2, $3, $4, 'user', $5, $6, $5, 1, 1, 1, $7, $8, false)",
      [settlementId, crypto.randomUUID(), groupId, seq, authorId, payeeId, hex(16), hex(64)],
    ),
  );
  return settlementId;
}

async function voidSettlement(
  settlementId: string,
  voidSeq: number,
  voidAuthorId: string,
): Promise<void> {
  await withPg((db) =>
    db.query(
      "update public.ledger_settlements set void_seq = $2, void_author_id = $3, " +
        "void_author_generation = 1, void_signature = $4, voided_at = now() where id = $1",
      [settlementId, voidSeq, voidAuthorId, hex(64)],
    ),
  );
}

describe.skipIf(!isIntegrationTestReady)("get_account_keys for authored facts", () => {
  it("keeps a departed author's generation visible through the expense versions it wrote", async () => {
    const [alice, bob] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(alice, [bob]);
    await registerTestKeys(bob);
    await insertExpenseVersion(groupId, bob.id, 1);
    await departGroup(groupId, bob.id);

    expect(await visibleKeys(alice, [bob.id])).toEqual([[bob.id, 1]]);
  });

  it("keeps a deleted author's generation visible to members who share its facts", async () => {
    const [alice, carol] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(alice, [carol]);
    await registerTestKeys(carol);
    await insertExpenseVersion(groupId, carol.id, 1);
    await rpcOk(serviceClient(), "delete_account", { p_user_id: carol.id });

    expect(await visibleKeys(alice, [carol.id])).toEqual([[carol.id, 1]]);
  });

  it("keeps the generation of a member who voided a settlement after leaving", async () => {
    const [alice, bob, dave] = await createTestUsers(3);
    const groupId = await createGroupWithMembers(alice, [bob, dave]);
    await registerTestKeys(dave);
    const settlementId = await insertSettlement(groupId, 1, bob.id, alice.id);
    await voidSettlement(settlementId, 2, dave.id);
    await departGroup(groupId, dave.id);

    expect(await visibleKeys(alice, [dave.id])).toEqual([[dave.id, 1]]);
  });

  it("keeps a creator's generation visible after its epoch proof outlives the account", async () => {
    const [alice, erin] = await createTestUsers(2);
    const groupId = await createGroupWithMembers(alice, [erin]);
    await registerTestKeys(erin);
    await withPg((db) =>
      db.query(
        "insert into public.group_epochs (group_id, epoch, created_by, commitment, signature, " +
          "creator_generation) values ($1, 1, $2, $3, $4, 1)",
        [groupId, erin.id, hex(32), hex(64)],
      ),
    );
    await rpcOk(serviceClient(), "delete_account", { p_user_id: erin.id });

    expect(await visibleKeys(alice, [erin.id])).toEqual([[erin.id, 1]]);
  });

  it("omits authored generations from strangers and from callers who left the group", async () => {
    const [alice, bob, stranger] = await createTestUsers(3);
    const groupId = await createGroupWithMembers(alice, [bob]);
    await registerTestKeys(alice);
    await insertExpenseVersion(groupId, alice.id, 1);

    expect(await visibleKeys(stranger, [alice.id])).toEqual([]);
    expect(await visibleKeys(bob, [alice.id])).toEqual([[alice.id, 1]]);
    await departGroup(groupId, bob.id);
    expect(await visibleKeys(bob, [alice.id])).toEqual([]);
  });

  it("denies anon callers", async () => {
    const [someone] = await createTestUsers(1);
    const anon = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    await expect(
      expectRpcError(anon.rpc("get_account_keys", { p_user_ids: [someone.id] })),
    ).resolves.toMatch(/permission denied/i);
  });
});
