import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { anonClient, registerKeys } from "@/lib/ledger/rpc-key-directory-test-support";
import { hex, rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createTestUsers, expectRpcError, withPg } from "@/test/integration-helpers";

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
    ).resolves.toBe("stale_account_key");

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

    const cases: Array<[number | null, string, string, string]> = [
      [active - 1, hex(32), hex(64), "stale_account_key"],
      [active + 1, hex(32), hex(64), "stale_account_key"],
      [0, hex(32), hex(64), "invalid_argument"],
      [null, hex(32), hex(64), "invalid_argument"],
      [active, hex(31), hex(64), "invalid_argument"],
      [active, hex(32), "\\x", "invalid_argument"],
      [active, hex(32), hex(1025), "invalid_argument"],
    ];
    for (const [generation, digest, bundle, code] of cases) {
      await expect(
        rpcErrorCode(client, "store_account_key_backup", {
          p_generation: generation,
          p_credential_id_digest: digest,
          p_sealed_bundle: bundle,
        }),
      ).resolves.toBe(code);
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
