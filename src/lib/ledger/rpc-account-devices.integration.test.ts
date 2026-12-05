import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { anonClient, registerKeys } from "@/lib/ledger/rpc-key-directory-test-support";
import { hex, rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createTestUsers,
  expectRpcError,
  signInSecondSession,
  withPg,
} from "@/test/integration-helpers";

interface DeviceMark {
  id: string;
  current: boolean;
}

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
