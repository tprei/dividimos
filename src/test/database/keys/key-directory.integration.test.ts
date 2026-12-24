import { describe, expect, it } from "vitest";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { hex, rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createE2eeActor, createTestUsers, withPg } from "@/test/integration-helpers";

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
    await createKeyedGroup({ owner: user, accepted: [], invited: [other], name: "Grupo compartilhado" });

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
    await createKeyedGroup({ owner: user, accepted: [], invited: [peer], name: "Dupla" });

    await createE2eeActor(stranger);

    const keys = await rpcOk<Array<{ userId: string }>>(authenticateAs(user), "get_account_keys", {
      p_user_ids: [stranger.id, user.id, peer.id],
    });
    expect(keys.map((k) => k.userId).sort()).toEqual([user.id, peer.id].sort());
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
