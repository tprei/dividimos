import { afterAll, describe, expect, it } from "vitest";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { decodeInviteLink } from "@/groups/infrastructure/invite-wire";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import { inviteLinkArgs } from "@/test/e2ee-actor";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createGroupArgs,
  createTestUsers,
  expectMembershipDenied,
  expectRpcError,
  createE2eeActor,
  rpcDecoded,
  withPg,
} from "@/test/integration-helpers";

interface UserProfilePayload {
  id: string;
  handle: string;
  name: string;
  avatarUrl: string | null;
}

describe.skipIf(!isIntegrationTestReady)("account deletion race guards", () => {
  const createdGroupIds: string[] = [];

  afterAll(async () => {
    if (createdGroupIds.length === 0) return;
    await withPg(async (pg) => {
      await pg.query("delete from public.groups where id = any($1::uuid[])", [createdGroupIds]);
    });
  });

  it("serializes in-flight mutating RPCs against delete_account and prevents ghost resurrection", async () => {
    const [victim, creator] = await createTestUsers(2);
    const victimClient = authenticateAs(victim);
    const creatorClient = authenticateAs(creator);

    const groupId = await createKeyedGroup({ owner: creator, accepted: [], name: "Grupo do Link" });
    createdGroupIds.push(groupId);

    const { args: link } = await inviteLinkArgs(await createE2eeActor(creator), groupId);
    const { token } = await rpcDecoded(creatorClient, "create_invite_link", link, decodeInviteLink);
    expect(token).toBeTruthy();
    const create = await createGroupArgs(victim, "Ghost Group");
    const databaseUrl = process.env.SUPABASE_DB_URL;
    if (!databaseUrl) throw new Error("SUPABASE_DB_URL is required");
    const { contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: "SELECT public.delete_account($1)",
        lockParams: [victim.id],
        queryContains: ["update_profile", "create_group", "join_via_link"],
        expectedRacers: 3,
      },
      () =>
        Promise.all([
          expect(expectRpcError(victimClient.rpc("update_profile", { p_name: "Ghost Name" }))).resolves.toBe(
            "account_deleted",
          ),
          expectMembershipDenied(() => victimClient.rpc("create_group", create), "account_deleted", create.p_group_id),
          expectMembershipDenied(
            () => victimClient.rpc("join_via_link", { p_token: token }),
            "account_deleted",
            groupId,
          ),
        ]),
    );
    expect(contention.observed).toBe(true);

    await withPg(async (pg) => {
      const userRes = await pg.query<{
        name: string;
        handle: string;
        onboarded: boolean;
        deleted_at: string | null;
      }>("select name, handle, onboarded, deleted_at from public.users where id = $1", [victim.id]);
      expect(userRes.rows).toHaveLength(1);
      const row = userRes.rows[0];
      expect(row.handle).toMatch(/^deleted_[0-9a-f]{22}$/);
      expect(row.name).toBe("Conta excluída");
      expect(row.onboarded).toBe(false);
      expect(row.deleted_at).not.toBeNull();

      const memberRes = await pg.query("select 1 from public.group_members where user_id = $1", [victim.id]);
      expect(memberRes.rows).toHaveLength(0);
    });
  });

  it("repairs a seeded ghost account when delete_account is retried", async () => {
    const [ghostUser, groupHost] = await createTestUsers(2);
    const freshGroupId = await createKeyedGroup({
      owner: groupHost,
      accepted: [ghostUser],
      name: "Grupo de Teste Ghost",
    });
    createdGroupIds.push(freshGroupId);

    await withPg(async (pg) => {
      await pg.query(
        "update public.users set handle = 'ghost_x', name = 'Ghost Real', onboarded = true, deleted_at = now() where id = $1",
        [ghostUser.id],
      );
    });

    if (!adminClient) throw new Error("service role key missing");
    const repairRes = await adminClient.rpc("delete_account", {
      p_user_id: ghostUser.id,
    });
    expect(repairRes.error).toBeNull();

    await withPg(async (pg) => {
      const userRes = await pg.query<{
        name: string;
        handle: string;
        onboarded: boolean;
        deleted_at: string | null;
      }>("select name, handle, onboarded, deleted_at from public.users where id = $1", [ghostUser.id]);
      expect(userRes.rows).toHaveLength(1);
      const row = userRes.rows[0];
      expect(row.handle).toMatch(/^deleted_[0-9a-f]{22}$/);
      expect(row.handle).not.toBe("ghost_x");
      expect(row.name).toBe("Conta excluída");
      expect(row.onboarded).toBe(false);
      expect(row.deleted_at).not.toBeNull();

      const memberRes = await pg.query("select 1 from public.group_members where user_id = $1", [ghostUser.id]);
      expect(memberRes.rows).toHaveLength(0);
    });
  });

  it("lookup_user_by_handle hides deleted accounts but finds live users", async () => {
    const [liveUser, toDeleteUser] = await createTestUsers(2);

    await withPg(async (pg) => {
      await pg.query("update public.users set deleted_at = now() where id = $1", [toDeleteUser.id]);
    });

    if (!adminClient) throw new Error("service role key missing");

    const deletedLookup = await adminClient.rpc("lookup_user_by_handle", {
      p_handle: toDeleteUser.handle,
    });
    expect(deletedLookup.error).toBeNull();
    expect(deletedLookup.data).toBeNull();

    const liveLookup = await adminClient.rpc("lookup_user_by_handle", {
      p_handle: liveUser.handle,
    });
    expect(liveLookup.error).toBeNull();
    const liveData = liveLookup.data as UserProfilePayload | null;
    expect(liveData).not.toBeNull();
    expect(liveData?.id).toBe(liveUser.id);
    expect(liveData?.handle).toBe(liveUser.handle);
    expect(liveData?.name).toBe(liveUser.name);
  });

  it("keeps normal profile updates and group creation working for live accounts", async () => {
    const [liveUser] = await createTestUsers(1);
    const client = authenticateAs(liveUser);

    const updateRes = await client.rpc("update_profile", {
      p_name: "Usuario Live Atualizado",
    });
    expect(updateRes.error).toBeNull();
    const updated = updateRes.data as UserProfilePayload | null;
    expect(updated?.id).toBe(liveUser.id);
    expect(updated?.name).toBe("Usuario Live Atualizado");

    const { groupId } = await rpcDecoded(
      client,
      "create_group",
      await createGroupArgs(liveUser, "Grupo Valido Sem Erro"),
      decodeMutationAck,
    );
    expect(groupId).toBeDefined();
    createdGroupIds.push(groupId);
  });
});
