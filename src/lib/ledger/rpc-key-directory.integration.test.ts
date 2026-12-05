import { describe, expect, it } from "vitest";
import { registerKeys } from "@/lib/ledger/rpc-key-directory-test-support";
import { hex, rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createTestUsers, withPg } from "@/test/integration-helpers";

interface KeyRow {
  user_id: string;
  generation: number;
  identity_public_key: string;
  endorsement: string | null;
  superseded_at: string | null;
}

function payload(overrides: Record<string, unknown>) {
  return {
    p_identity_public_key: hex(32),
    p_encryption_public_key: hex(32),
    p_endorsement: null,
    p_device_label: "Celular",
    ...overrides,
  };
}

describe.skipIf(!isIntegrationTestReady)("account key directory", () => {
  it("registers a first generation without endorsement and creates a device", async () => {
    const user = (await createTestUsers(1))[0];
    const identity = hex(32);
    const result = await rpcOk(
      authenticateAs(user),
      "register_account_keys",
      payload({ p_identity_public_key: identity, p_device_label: "  Celular do teste  " }),
    );
    expect(result).toMatchObject({ generation: 1, deviceId: expect.any(String) });

    const rows = await withPg(async (db) => {
      const keys = await db.query<KeyRow>(
        "select user_id, generation, identity_public_key::text, endorsement::text, superseded_at::text from public.account_keys where user_id = $1 order by generation",
        [user.id],
      );
      const devices = await db.query<{ label: string; revoked_at: string | null }>(
        "select label, revoked_at::text from public.account_devices where user_id = $1",
        [user.id],
      );
      return { keys: keys.rows, devices: devices.rows };
    });
    expect(rows.keys).toEqual([
      {
        user_id: user.id,
        generation: 1,
        identity_public_key: identity,
        endorsement: null,
        superseded_at: null,
      },
    ]);
    expect(rows.devices).toEqual([{ label: "Celular do teste", revoked_at: null }]);
  });

  it("rejects malformed keys and labels with invalid_argument", async () => {
    const client = authenticateAs((await createTestUsers(1))[0]);
    const malformed = [
      { p_identity_public_key: hex(31) },
      { p_endorsement: hex(63) },
      { p_device_label: "   " },
      { p_device_label: "a".repeat(61) },
    ];
    for (const overrides of malformed) {
      const error = await rpcErrorCode(client, "register_account_keys", payload(overrides));
      expect(error).toBe("invalid_argument");
    }
  });

  it("supersedes the active generation on re-registration and round-trips endorsement", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);
    const endorsement = hex(64);
    await registerKeys(client, "Primeiro");
    const second = await rpcOk<{ generation: number }>(
      client,
      "register_account_keys",
      payload({ p_endorsement: endorsement, p_device_label: "Segundo" }),
    );
    expect(second.generation).toBe(2);
    const keys = await rpcOk<
      Array<{
        generation: number;
        endorsement: string | null;
        supersededAt: string | null;
        identityPublicKey: string;
        encryptionPublicKey: string;
      }>
    >(client, "get_account_keys", { p_user_ids: [user.id] });
    expect(keys.map((k) => k.generation)).toEqual([1, 2]);
    expect(keys[0].supersededAt).not.toBeNull();
    expect(keys[1].supersededAt).toBeNull();
    expect(keys[1].endorsement).toBe(endorsement);
    expect(keys[1].identityPublicKey).toMatch(/^\\x[0-9a-f]{64}$/);
    expect(keys[1].encryptionPublicKey).toMatch(/^\\x[0-9a-f]{64}$/);
  });

  it("rejects soft-deleted callers with account_deleted", async () => {
    const user = (await createTestUsers(1))[0];
    const client = authenticateAs(user);
    await registerKeys(client, "Celular");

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

    const results = await Promise.all([
      registerKeys(client, "Concorrente"),
      registerKeys(client, "Concorrente"),
    ]);
    expect(results.map((r) => r.generation).sort()).toEqual([1, 2]);

    const state = await withPg(async (db) => {
      const keys = await db.query<{ generation: number; superseded_at: string | null }>(
        "select generation, superseded_at::text from public.account_keys where user_id = $1 order by generation",
        [user.id],
      );
      const devices = await db.query("select 1 from public.account_devices where user_id = $1", [
        user.id,
      ]);
      return { keys: keys.rows, deviceCount: devices.rowCount };
    });

    expect(state.keys.map((k) => k.generation)).toEqual([1, 2]);
    expect(state.keys[0].superseded_at).not.toBeNull();
    expect(state.keys[1].superseded_at).toBeNull();
    expect(state.deviceCount).toBe(1);
  });
});
