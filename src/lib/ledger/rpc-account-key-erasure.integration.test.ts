import { describe, expect, it } from "vitest";
import { serviceClient } from "@/lib/ledger/rpc-key-directory-test-support";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { hex, rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { authenticateAs, createTestUsers, withPg } from "@/test/integration-helpers";

describe.skipIf(!isIntegrationTestReady)("delete_account key material purge", () => {
  it("removes private key material, keeps public generations and flags keyringed groups for rotation", async () => {
    const [user, member] = await createTestUsers(2);
    const client = authenticateAs(user);

    const keyringedGroupId = await createKeyedGroup({ owner: user, accepted: [member] });
    const invitedGroupId = await createKeyedGroup({
      owner: member, accepted: [], invited: [user], name: "Só convite",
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
