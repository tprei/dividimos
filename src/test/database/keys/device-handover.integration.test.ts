import { describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Client } from "pg";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { hex, rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createTestUser, createTestUsers, expectRpcError, signInSecondSession, type TestUser, withPg } from "@/test/integration-helpers";
import type { Database } from "@/shared/backend/database";

async function registerKeys(user: TestUser): Promise<SupabaseClient> {
  const client = authenticateAs(user);
  await rpcOk(client, "register_account_keys", {
    p_identity_public_key: hex(32),
    p_encryption_public_key: hex(32),
    p_endorsement: null,
    p_device_label: "Celular",
  });
  return client;
}

type KeyProposal = { identity: string; encryption: string; endorsement: string };

const keyProposal = (): KeyProposal => ({
  identity: hex(32),
  encryption: hex(32),
  endorsement: hex(64),
});

function disconnectArgs(deviceId: string, next: KeyProposal, expectedGeneration: number) {
  return {
    p_device_id: deviceId,
    p_identity_public_key: next.identity,
    p_encryption_public_key: next.encryption,
    p_endorsement: next.endorsement,
    p_expected_generation: expectedGeneration,
  };
}

function successorRow(generation: number, next: KeyProposal) {
  return {
    generation,
    identity: next.identity,
    encryption: next.encryption,
    endorsement: next.endorsement,
    superseded: false,
  };
}

function anonClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error("Supabase anon environment missing");
  return createClient(url, anonKey, { auth: { persistSession: false } });
}

interface DisconnectFixture {
  alice: TestUser;
  owner: SupabaseClient<Database>;
  target: SupabaseClient<Database>;
  ownerDeviceId: string;
  targetDeviceId: string;
  acceptedGroupId: string;
  invitedGroupId: string;
  outsideGroupId: string;
  keyedGroupIds: string[];
}

async function disconnectFixture(): Promise<DisconnectFixture> {
  const [alice, peer] = await createTestUsers(2);
  const acceptedGroupId = await createKeyedGroup({ owner: alice, accepted: [peer] });
  const invitedGroupId = await createKeyedGroup({
    owner: peer,
    accepted: [],
    invited: [alice],
    name: "Só convite",
  });
  const outsideGroupId = await createKeyedGroup({
    owner: peer,
    accepted: [],
    name: "Sem a conta revogada",
  });
  const owner = authenticateAs(alice);
  const ownerDevices = await withPg((db) =>
    db.query<{ id: string }>(
      "select id::text as id from public.account_devices where user_id = $1",
      [alice.id],
    ),
  );
  const target = await signInSecondSession(alice);
  const targetDevice = await rpcOk<{ deviceId: string }>(target, "register_device", {
    p_label: "Tablet",
  });
  return {
    alice,
    owner,
    target,
    ownerDeviceId: ownerDevices.rows[0]!.id,
    targetDeviceId: targetDevice.deviceId,
    acceptedGroupId,
    invitedGroupId,
    outsideGroupId,
    keyedGroupIds: [acceptedGroupId, invitedGroupId].sort(),
  };
}

async function disconnectState(f: DisconnectFixture) {
  return withPg(async (db) => {
    const keys = await db.query<{
      generation: number;
      identity: string;
      encryption: string;
      endorsement: string | null;
      superseded: boolean;
    }>(
      "select generation, identity_public_key::text as identity, " +
        "encryption_public_key::text as encryption, endorsement::text as endorsement, " +
        "superseded_at is not null as superseded " +
        "from public.account_keys where user_id = $1 order by generation",
      [f.alice.id],
    );
    const devices = await db.query<{ id: string; revoked: boolean; live: boolean }>(
      "select d.id::text as id, d.revoked_at is not null as revoked, " +
        "exists (select 1 from auth.sessions s where s.id = d.session_id) as live " +
        "from public.account_devices d where d.user_id = $1 order by d.created_at, d.id",
      [f.alice.id],
    );
    const flagged = await db.query<{ id: string }>(
      "select id::text as id from public.groups " +
        "where id = any($1::uuid[]) and rotation_required_at is not null",
      [[f.acceptedGroupId, f.invitedGroupId, f.outsideGroupId]],
    );
    return {
      keys: keys.rows,
      devices: devices.rows,
      flagged: flagged.rows.map((row) => row.id).sort(),
    };
  });
}

type RpcOutcome = { error: { message: string } | null };
type QueuedCall = { fn: string; run: () => PromiseLike<RpcOutcome> };

async function lockWaiters(monitor: Client, fn: string): Promise<number> {
  const { rows } = await monitor.query<{ waiting: number }>(
    "select count(*)::int as waiting from pg_stat_activity " +
      "where pid <> pg_backend_pid() and state = 'active' " +
      "and wait_event_type = 'Lock' and query ilike $1",
    [`%${fn}%`],
  );
  return rows[0].waiting;
}

// Each call is observed blocked before the next one starts, and PostgreSQL
// grants a contended lock in queue order, so once the held key lock is
// released the calls run in the order given.
async function queueBehindKeyLock(
  userId: string,
  calls: ReadonlyArray<QueuedCall>,
): Promise<RpcOutcome[]> {
  const databaseUrl = process.env.SUPABASE_DB_URL;
  if (!databaseUrl) throw new Error("SUPABASE_DB_URL is not set");
  const holder = new Client(databaseUrl);
  const monitor = new Client(databaseUrl);
  await Promise.all([holder.connect(), monitor.connect()]);
  try {
    await holder.query("begin");
    await holder.query("select pg_advisory_xact_lock(hashtextextended($1::text, 73110922))", [
      userId,
    ]);
    const outcomes: Array<Promise<RpcOutcome>> = [];
    for (const call of calls) {
      const queued = (await lockWaiters(monitor, call.fn)) + 1;
      outcomes.push(Promise.resolve(call.run()));
      const deadline = Date.now() + 5000;
      while ((await lockWaiters(monitor, call.fn)) < queued) {
        if (Date.now() > deadline) throw new Error(`${call.fn} never queued behind the key lock`);
      }
    }
    await holder.query("commit");
    return await Promise.all(outcomes);
  } finally {
    await Promise.all([holder.end(), monitor.end()]);
  }
}

describe.skipIf(!isIntegrationTestReady)("revoke_device with an expected generation", () => {
  it("rotates to the proposed successor, ends the other session and flags only the revoked account's groups", async () => {
    const f = await disconnectFixture();
    const before = await disconnectState(f);
    const next = keyProposal();
    const topics = [
      `group:${f.acceptedGroupId}`,
      `group:${f.invitedGroupId}`,
      `group:${f.outsideGroupId}`,
      `user:${f.alice.id}`,
    ];
    await withPg((db) =>
      db.query("delete from realtime.messages where topic = any($1::text[])", [topics]),
    );

    await rpcOk(f.owner, "revoke_device", disconnectArgs(f.targetDeviceId, next, 1));

    await expect(rpcErrorCode(f.target, "list_my_devices", {})).resolves.toBe("session_revoked");
    const after = await disconnectState(f);
    expect(after).toEqual({
      keys: [{ ...before.keys[0], superseded: true }, successorRow(2, next)],
      devices: [
        { id: f.ownerDeviceId, revoked: false, live: true },
        { id: f.targetDeviceId, revoked: true, live: false },
      ],
      flagged: f.keyedGroupIds,
    });
    const events = await withPg((db) =>
      db.query<{ topic: string; event: string }>(
        "select topic, event from realtime.messages where topic = any($1::text[])",
        [topics],
      ),
    );
    expect(events.rows.map((row) => `${row.topic} ${row.event}`).sort()).toEqual(
      [`group:${f.acceptedGroupId}`, `group:${f.invitedGroupId}`, `user:${f.alice.id}`]
        .map((topic) => `${topic} keyring`)
        .sort(),
    );

    await rpcOk(f.owner, "revoke_device", disconnectArgs(f.targetDeviceId, keyProposal(), 1));
    expect(await disconnectState(f)).toEqual(after);
  });

  it("denies outsiders, the calling session and a stale or absent generation without side effects", async () => {
    const f = await disconnectFixture();
    const before = await disconnectState(f);
    const strangerClient = await registerKeys(await createTestUser());

    await expect(
      rpcErrorCode(strangerClient, "revoke_device", disconnectArgs(f.targetDeviceId, keyProposal(), 1)),
    ).resolves.toBe("device_not_found");
    await expect(
      rpcErrorCode(f.owner, "revoke_device", disconnectArgs(f.ownerDeviceId, keyProposal(), 1)),
    ).resolves.toBe("invalid_operation");
    await expect(
      rpcErrorCode(f.owner, "revoke_device", disconnectArgs(f.targetDeviceId, keyProposal(), 2)),
    ).resolves.toBe("stale_account_key");
    for (const expected of [0, null]) {
      await expect(
        rpcErrorCode(f.owner, "revoke_device", {
          ...disconnectArgs(f.targetDeviceId, keyProposal(), 1),
          p_expected_generation: expected,
        }),
      ).resolves.toBe("invalid_argument");
    }
    await expect(
      expectRpcError(
        anonClient().rpc("revoke_device", disconnectArgs(f.targetDeviceId, keyProposal(), 1)),
      ),
    ).resolves.toMatch(/permission denied/);
    expect(await disconnectState(f)).toEqual(before);

    const keyless = await createTestUser();
    const orphan = await withPg((db) =>
      db.query<{ id: string }>(
        "insert into public.account_devices (user_id, label) values ($1, 'Antigo') returning id::text as id",
        [keyless.id],
      ),
    );
    const orphanId = orphan.rows[0].id;
    await expect(
      rpcErrorCode(authenticateAs(keyless), "revoke_device", disconnectArgs(orphanId, keyProposal(), 1)),
    ).resolves.toBe("stale_account_key");
    const live = await withPg((db) =>
      db.query("select 1 from public.account_devices where id = $1 and revoked_at is null", [orphanId]),
    );
    expect(live.rowCount).toBe(1);
  });

  async function expectRevokedBehindDisconnect(
    queued: (f: DisconnectFixture) => Promise<QueuedCall> | QueuedCall,
  ): Promise<DisconnectFixture> {
    const f = await disconnectFixture();
    const late = await queued(f);
    const before = await disconnectState(f);
    const winner = keyProposal();
    const [disconnect, outcome] = await queueBehindKeyLock(f.alice.id, [
      {
        fn: "revoke_device",
        run: () => f.owner.rpc("revoke_device", disconnectArgs(f.targetDeviceId, winner, 1)),
      },
      late,
    ]);

    expect(disconnect.error).toBeNull();
    expect(outcome.error?.message).toBe("session_revoked");
    expect(await disconnectState(f)).toEqual({
      keys: [{ ...before.keys[0], superseded: true }, successorRow(2, winner)],
      devices: before.devices.map((device) =>
        device.id === f.targetDeviceId ? { ...device, revoked: true, live: false } : device,
      ),
      flagged: f.keyedGroupIds,
    });
    return f;
  }

  it("lets the first of two racing disconnects rotate and rejects the other session as revoked", async () => {
    await expectRevokedBehindDisconnect((f) => ({
      fn: "revoke_device",
      run: () => f.target.rpc("revoke_device", disconnectArgs(f.ownerDeviceId, keyProposal(), 1)),
    }));
  });

  it("rejects a revoked session's queued disconnect of a device that is already disconnected", async () => {
    await expectRevokedBehindDisconnect(async (f) => {
      const old = await rpcOk<{ deviceId: string }>(await signInSecondSession(f.alice), "register_device", {
        p_label: "Antigo",
      });
      await withPg((db) =>
        db.query("update public.account_devices set revoked_at = now() where id = $1", [old.deviceId]),
      );
      return {
        fn: "revoke_device",
        run: () => f.target.rpc("revoke_device", disconnectArgs(old.deviceId, keyProposal(), 1)),
      };
    });
  });

  it("adds no generation for a registration queued behind a disconnect of its session", async () => {
    await expectRevokedBehindDisconnect((f) => ({
      fn: "register_account_keys",
      run: () => {
        const registered = keyProposal();
        return f.target.rpc("register_account_keys", {
          p_identity_public_key: registered.identity,
          p_encryption_public_key: registered.encryption,
          p_endorsement: registered.endorsement,
          p_device_label: "Tablet",
        });
      },
    }));
  });

  it("never re-registers a device whose disconnect committed while it waited", async () => {
    await expectRevokedBehindDisconnect((f) => ({
      fn: "register_device",
      run: () => f.target.rpc("register_device", { p_label: "Tablet de novo" }),
    }));
  });

  it("stores no backup queued behind a disconnect of its session", async () => {
    const f = await expectRevokedBehindDisconnect((fixture) => ({
      fn: "store_account_key_backup",
      run: () =>
        fixture.target.rpc("store_account_key_backup", {
          p_generation: 2,
          p_credential_id_digest: hex(32),
          p_sealed_bundle: hex(64),
        }),
    }));
    const backups = await withPg((db) =>
      db.query("select 1 from public.account_key_backups where user_id = $1", [f.alice.id]),
    );
    expect(backups.rowCount).toBe(0);
  });

  it("rejects a disconnect queued behind the target session registering a generation", async () => {
    const f = await disconnectFixture();
    const before = await disconnectState(f);
    const registered = keyProposal();
    const [registration, disconnect] = await queueBehindKeyLock(f.alice.id, [
      {
        fn: "register_account_keys",
        run: () =>
          f.target.rpc("register_account_keys", {
            p_identity_public_key: registered.identity,
            p_encryption_public_key: registered.encryption,
            p_endorsement: registered.endorsement,
            p_device_label: "Tablet",
          }),
      },
      {
        fn: "revoke_device",
        run: () => f.owner.rpc("revoke_device", disconnectArgs(f.targetDeviceId, keyProposal(), 1)),
      },
    ]);

    expect(registration.error).toBeNull();
    expect(disconnect.error?.message).toBe("stale_account_key");
    expect(await disconnectState(f)).toEqual({
      keys: [{ ...before.keys[0], superseded: true }, successorRow(2, registered)],
      devices: before.devices,
      flagged: [],
    });
  });
});
