import { describe, expect, it } from "vitest";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { hex, rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createTestUser, createTestUsers, signInSecondSession, withPg } from "@/test/integration-helpers";
import { registerGeneration } from "@/test/rpc-group-keyring-test-support";

interface KeyDirectoryRow {
  user_id: string;
  generation: number;
}

async function activeGenerations(userIds: string[]): Promise<Map<string, number>> {
  const rows = await withPg((db) =>
    db.query<KeyDirectoryRow>(
      "select user_id, generation from public.account_keys " +
        "where user_id = any($1::uuid[]) and superseded_at is null",
      [userIds],
    ),
  );
  return new Map(rows.rows.map((row) => [row.user_id, row.generation]));
}

describe.skipIf(!isIntegrationTestReady)("revoke_device rotation flag", () => {
  it("revokes a second session's device and flags accepted and invited keyringed groups", async () => {
    const [alice, peer] = await createTestUsers(2);
    const acceptedGroupId = await createKeyedGroup({ owner: alice, accepted: [peer] });
    const invitedGroupId = await createKeyedGroup({
      owner: peer,
      accepted: [],
      invited: [alice],
      name: "Só convite",
    });

    const generations = await activeGenerations([alice.id]);

    // The caller's own session cannot be revoked (invalid_operation, covered
    // by the device tests), so a second signed-in device provides the target.
    const client = authenticateAs(alice);
    const second = await signInSecondSession(alice);
    const device = await rpcOk<{ deviceId: string }>(second, "register_device", {
      p_label: "Tablet",
    });

    await rpcOk(client, "revoke_device", {
      p_device_id: device.deviceId,
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: hex(64),
      p_expected_generation: generations.get(alice.id),
    });

    const groups = await withPg((db) =>
      db.query<{ id: string; rotation_required_at: string | null }>(
        "select id, rotation_required_at::text from public.groups where id = any($1::uuid[]) order by id",
        [[acceptedGroupId, invitedGroupId]],
      ),
    );
    const flags = new Map(
      groups.rows.map((g: { id: string; rotation_required_at: string | null }) => [
        g.id,
        g.rotation_required_at,
      ]),
    );
    // Invitees receive wraps too, so invited keyringed groups flag as well.
    expect(flags.get(acceptedGroupId)).toEqual(expect.any(String));
    expect(flags.get(invitedGroupId)).toEqual(expect.any(String));

    // Revoking an already-revoked device succeeds without error.
    await rpcOk(client, "revoke_device", {
      p_device_id: device.deviceId,
      p_identity_public_key: hex(32),
      p_encryption_public_key: hex(32),
      p_endorsement: hex(64),
      p_expected_generation: generations.get(alice.id),
    });

    const stranger = await createTestUser();
    await expect(
      rpcErrorCode(authenticateAs(stranger), "revoke_device", {
        p_device_id: device.deviceId,
        p_identity_public_key: hex(32),
        p_encryption_public_key: hex(32),
        p_endorsement: hex(64),
        p_expected_generation: 1,
      }),
    ).resolves.toBe("device_not_found");
  });
});

describe.skipIf(!isIntegrationTestReady)("register_account_keys keyring broadcast", () => {
  it("broadcasts keyring to keyringed groups and invitee user topics", async () => {
    const [alice, bob] = await createTestUsers(2);
    const acceptedGroupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    const invitedGroupId = await createKeyedGroup({ owner: bob, accepted: [], invited: [alice], name: "Só convite" });

    const topics = [`group:${acceptedGroupId}`, `group:${invitedGroupId}`, `user:${alice.id}`];
    await withPg((db) =>
      db.query("delete from realtime.messages where topic = any($1::text[])", [topics]),
    );

    await registerGeneration(alice, 2, "Redifusão");

    const events = await withPg((db) =>
      db.query<{ topic: string; event: string }>(
        "select topic, event from realtime.messages where topic = any($1::text[]) order by topic",
        [topics],
      ),
    );
    expect(events.rows.map((row) => [row.topic, row.event]).sort()).toEqual(
      topics.map((topic) => [topic, "keyring"]).sort(),
    );
  });
});
