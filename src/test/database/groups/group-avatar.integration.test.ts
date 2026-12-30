import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sealGroupProfile } from "@/groups/infrastructure/group-profile-format";
import { type GroupProfileV1 } from "@/groups/domain/group-profile";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import {
  authenticateAs,
  createTestUsers,
  dmArgs,
  expectRpcError,
  rpcDecoded,
  type TestUser,
} from "@/test/integration-helpers";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";
import type { Database } from "@/shared/backend/database";

function rpcData({ data, error }: { data: unknown; error: { message: string } | null }): unknown {
  if (error) throw new Error(error.message);
  return data;
}

// The setter stores profile_ct without opening it; decryption under the epoch key is covered by group-profile-sealed.integration.test.ts.
async function sealedProfile(groupId: string, revision: number): Promise<string> {
  const key = await importAeadKey(generateSymmetricKeyBytes());
  const value: GroupProfileV1 = { v: 1, name: "Avatares", avatar: { kind: "initials" } };
  return toPgBytea(await sealGroupProfile({ groupId, epoch: 1, revision, key, value }));
}

describe.skipIf(!isIntegrationTestReady)("group profile setter and metadata", () => {
  let owner: TestUser;
  let member: TestUser;
  let pending: TestUser;
  let outsider: TestUser;
  let ownerClient: SupabaseClient<Database>;
  let memberClient: SupabaseClient<Database>;
  let pendingClient: SupabaseClient<Database>;
  let outsiderClient: SupabaseClient<Database>;
  let service: SupabaseClient<Database>;

  beforeAll(async () => {
    if (!adminClient) throw new Error("service client unavailable");
    service = adminClient;
    [owner, member, pending, outsider] = await createTestUsers(4);
    ownerClient = authenticateAs(owner);
    memberClient = authenticateAs(member);
    pendingClient = authenticateAs(pending);
    outsiderClient = authenticateAs(outsider);
  });

  it("stores the sealed profile at the next revision and returns it only to accepted members", async () => {
    const groupId = await createKeyedGroup({ owner, accepted: [member], invited: [pending] });
    const ct = await sealedProfile(groupId, 2);
    const ack = rpcData(
      await ownerClient.rpc("set_group_avatar", {
        p_group_id: groupId,
        p_expected_profile_revision: 1,
        p_profile_epoch: 1,
        p_profile_ct: ct,
      }),
    );
    expect(ack).toEqual({ groupId, ledgerVersion: expect.any(Number), profileRevision: 2 });

    const metadata = rpcData(
      await memberClient.rpc("get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 1 }),
    );
    expect(metadata).toMatchObject({ profile: { epoch: 1, revision: 2, ct } });
    expect(metadata).toHaveProperty("group");
    expect(metadata).not.toHaveProperty(["group", "name"]);
    expect(metadata).not.toHaveProperty("avatar");

    await expect(
      expectRpcError(outsiderClient.rpc("get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 1 })),
    ).resolves.toContain("not_a_member");
  });

  it("replays an identical write and rejects a stale revision or another epoch", async () => {
    const groupId = await createKeyedGroup({ owner, accepted: [member] });
    const args = {
      p_group_id: groupId,
      p_expected_profile_revision: 1,
      p_profile_epoch: 1,
      p_profile_ct: await sealedProfile(groupId, 2),
    };
    const ack = rpcData(await ownerClient.rpc("set_group_avatar", args));
    expect(rpcData(await ownerClient.rpc("set_group_avatar", args))).toEqual(ack);

    await expect(
      expectRpcError(
        ownerClient.rpc("set_group_avatar", {
          ...args,
          p_profile_ct: await sealedProfile(groupId, 2),
        }),
      ),
    ).resolves.toContain("stale_version");
    await expect(
      expectRpcError(
        ownerClient.rpc("set_group_avatar", {
          ...args,
          p_expected_profile_revision: 2,
          p_profile_epoch: 2,
          p_profile_ct: await sealedProfile(groupId, 3),
        }),
      ),
    ).resolves.toContain("stale_epoch");
  });

  it("limits the setter to accepted members", async () => {
    const groupId = await createKeyedGroup({ owner, accepted: [member], invited: [pending] });
    const args = {
      p_group_id: groupId,
      p_expected_profile_revision: 1,
      p_profile_epoch: 1,
      p_profile_ct: await sealedProfile(groupId, 2),
    };
    await expect(expectRpcError(service.rpc("set_group_avatar", args))).resolves.toMatch(/permission denied/);
    await expect(expectRpcError(pendingClient.rpc("set_group_avatar", args))).resolves.toContain("not_a_member");
    await expect(expectRpcError(outsiderClient.rpc("set_group_avatar", args))).resolves.toContain("not_a_member");
  });

  it("rejects malformed envelopes, a photo id without bytes, and direct messages", async () => {
    const groupId = await createKeyedGroup({ owner, accepted: [member] });
    const base = { p_group_id: groupId, p_expected_profile_revision: 1, p_profile_epoch: 1 };
    await expect(
      expectRpcError(
        ownerClient.rpc("set_group_avatar", {
          ...base,
          p_profile_ct: toPgBytea(new Uint8Array(28)),
        }),
      ),
    ).resolves.toContain("invalid_argument");
    await expect(
      expectRpcError(
        ownerClient.rpc("set_group_avatar", {
          ...base,
          p_profile_ct: await sealedProfile(groupId, 2),
          p_photo_id: crypto.randomUUID(),
        }),
      ),
    ).resolves.toContain("invalid_argument");

    const dm = await rpcDecoded(ownerClient, "get_or_create_dm", await dmArgs(owner, member.id), decodeMutationAck);
    await expect(
      expectRpcError(
        ownerClient.rpc("set_group_avatar", {
          ...base,
          p_group_id: dm.groupId,
          p_profile_ct: await sealedProfile(dm.groupId, 2),
        }),
      ),
    ).resolves.toContain("invalid_operation");
    const dmMetadata = rpcData(
      await ownerClient.rpc("get_group_ledger_metadata", { p_group_id: dm.groupId, p_chat_version: 1 }),
    );
    expect(dmMetadata).toHaveProperty("profile", null);
  });
});
