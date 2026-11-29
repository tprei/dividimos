import { describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  acceptInvitation,
  authenticateAs,
  createGroup,
  createTestUsers,
  expectRpcError,
  registerTestKeys,
  testWraps,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";

type RpcResult<T> = { data: T | null; error: { message: string } | null };

async function rpcOk<T>(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as RpcResult<T>;
  if (error) throw new Error(`${fn} failed: ${error.message}`);
  return data as T;
}

function rpcErrorCode(client: SupabaseClient, fn: string, args: Record<string, unknown>): Promise<string> {
  return expectRpcError(Promise.resolve(client.rpc(fn, args)));
}

function anonClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("the anon client needs the Supabase URL and anon key");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function keyedGroup(creator: TestUser, name: string, members: readonly TestUser[] = []): Promise<string> {
  const groupId = crypto.randomUUID();
  await rpcOk(authenticateAs(creator), "create_group", {
    p_group_id: groupId,
    p_name: name,
    p_member_ids: members.map((member) => member.id),
    p_wraps: await testWraps([creator, ...members], [1]),
  });
  return groupId;
}

async function currentEpoch(groupId: string): Promise<number | null> {
  const result = await withPg((db) =>
    db.query<{ current_epoch: number | null }>("select current_epoch from public.groups where id = $1", [groupId]),
  );
  return result.rows[0].current_epoch;
}

async function wrapCount(groupId: string, recipientId: string): Promise<number> {
  const result = await withPg((db) =>
    db.query<{ count: string }>(
      "select count(*) from public.keyring_wraps where group_id = $1 and recipient_id = $2",
      [groupId, recipientId],
    ),
  );
  return Number(result.rows[0].count);
}

async function rotateTo(actor: TestUser, groupId: string, members: readonly TestUser[], epoch: number): Promise<void> {
  await rpcOk(authenticateAs(actor), "rotate_group_epoch", {
    p_group_id: groupId,
    p_expected_epoch: epoch - 1,
    p_wraps: await testWraps(members, [epoch]),
  });
}

async function rotationRequiredAt(groupId: string): Promise<string | null> {
  const result = await withPg((db) =>
    db.query<{ rotation_required_at: string | null }>(
      "select rotation_required_at::text from public.groups where id = $1",
      [groupId],
    ),
  );
  return result.rows[0].rotation_required_at;
}

async function keyringBroadcasts(topic: string): Promise<number> {
  const result = await withPg((db) =>
    db.query<{ count: string }>(
      "select count(*) from realtime.messages where topic = $1 and event = 'keyring'",
      [topic],
    ),
  );
  return Number(result.rows[0].count);
}

describe.skipIf(!isIntegrationTestReady)("keyed membership RPCs", () => {
  describe("create_group", () => {
    it("creates the group with an epoch-1 keyring wrapped for every member", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = crypto.randomUUID();
      const ack = await rpcOk<{ groupId: string }>(authenticateAs(ana), "create_group", {
        p_group_id: groupId,
        p_name: "Viagem",
        p_member_ids: [bruno.id],
        p_wraps: await testWraps([ana, bruno], [1]),
      });

      expect(ack.groupId).toBe(groupId);
      expect(await currentEpoch(groupId)).toBe(1);
      expect(await wrapCount(groupId, ana.id)).toBe(1);
      expect(await wrapCount(groupId, bruno.id)).toBe(1);
    });

    it("refuses wraps that miss a member, repeat a member, or name an outsider", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      await Promise.all([ana, bruno, carla].map(registerTestKeys));
      const client = authenticateAs(ana);
      const create = async (wraps: unknown) =>
        rpcErrorCode(client, "create_group", {
          p_group_id: crypto.randomUUID(),
          p_name: "Incompleto",
          p_member_ids: [bruno.id],
          p_wraps: wraps,
        });

      expect(await create(await testWraps([ana], [1]))).toBe("incomplete_wraps");
      expect(await create(await testWraps([ana, ana], [1]))).toBe("incomplete_wraps");
      expect(await create(await testWraps([ana, carla], [1]))).toBe("incomplete_wraps");
    });

    it("refuses an id that already exists", async () => {
      const [ana] = await createTestUsers(1);
      const groupId = await keyedGroup(ana, "Primeiro");
      const code = await rpcErrorCode(authenticateAs(ana), "create_group", {
        p_group_id: groupId,
        p_name: "Segundo",
        p_member_ids: [],
        p_wraps: await testWraps([ana], [1]),
      });
      expect(code).toBe("invalid_argument");
    });

    it("refuses a member without registered keys", async () => {
      const [ana, semChave] = await createTestUsers(2);
      const code = await rpcErrorCode(authenticateAs(ana), "create_group", {
        p_group_id: crypto.randomUUID(),
        p_name: "Sem chave",
        p_member_ids: [semChave.id],
        p_wraps: await testWraps([ana], [1]),
      });
      expect(code).toBe("recipient_has_no_keys");
    });
  });

  describe("invite_member", () => {
    it("requires wraps for every epoch for the invitee", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const groupId = await keyedGroup(ana, "Rotacionado", [bruno]);
      await acceptInvitation(bruno, groupId);
      await rotateTo(ana, groupId, [ana, bruno], 2);
      const client = authenticateAs(ana);

      expect(
        await rpcErrorCode(client, "invite_member", {
          p_group_id: groupId,
          p_user_id: carla.id,
          p_wraps: await testWraps([carla], [1]),
        }),
      ).toBe("incomplete_wraps");
      expect(
        await rpcErrorCode(client, "invite_member", { p_group_id: groupId, p_user_id: carla.id, p_wraps: null }),
      ).toBe("invalid_argument");

      await rpcOk(client, "invite_member", {
        p_group_id: groupId,
        p_user_id: carla.id,
        p_wraps: await testWraps([carla], [1, 2]),
      });
      expect(await wrapCount(groupId, carla.id)).toBe(2);
    });

    it("refuses wraps addressed to someone other than the invitee", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      await Promise.all([bruno, carla].map(registerTestKeys));
      const groupId = await keyedGroup(ana, "Errado");
      const code = await rpcErrorCode(authenticateAs(ana), "invite_member", {
        p_group_id: groupId,
        p_user_id: bruno.id,
        p_wraps: await testWraps([carla], [1]),
      });
      expect(code).toBe("incomplete_wraps");
    });

    it("refuses an invitee without keys", async () => {
      const [ana, semChave] = await createTestUsers(2);
      const groupId = await keyedGroup(ana, "Convite sem chave");
      const code = await rpcErrorCode(authenticateAs(ana), "invite_member", {
        p_group_id: groupId,
        p_user_id: semChave.id,
        p_wraps: [],
      });
      expect(code).toBe("recipient_has_no_keys");
    });

    it("invites into a group without a keyring only when no wraps are sent", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await createGroup(ana, "Sem chaveiro");
      const client = authenticateAs(ana);

      expect(
        await rpcErrorCode(client, "invite_member", {
          p_group_id: groupId,
          p_user_id: bruno.id,
          p_wraps: await testWraps([bruno], [1]),
        }),
      ).toBe("invalid_argument");
      await rpcOk(client, "invite_member", { p_group_id: groupId, p_user_id: bruno.id, p_wraps: null });
      expect(await wrapCount(groupId, bruno.id)).toBe(0);
    });

    it("denies an outsider before looking at the wraps", async () => {
      const [ana, outsider, bruno] = await createTestUsers(3);
      const groupId = await keyedGroup(ana, "Fechado");
      const code = await rpcErrorCode(authenticateAs(outsider), "invite_member", {
        p_group_id: groupId,
        p_user_id: bruno.id,
        p_wraps: await testWraps([bruno], [1]),
      });
      expect(code).toBe("not_a_member");
    });
  });

  describe("get_or_create_dm", () => {
    it("creates a DM with an epoch-1 keyring and returns the existing one afterwards", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = crypto.randomUUID();
      const first = await rpcOk<{ groupId: string; created: boolean }>(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        p_group_id: groupId,
        p_wraps: await testWraps([ana, bruno], [1]),
      });
      expect(first).toMatchObject({ groupId, created: true });
      expect(await currentEpoch(groupId)).toBe(1);

      const second = await rpcOk<{ groupId: string; created: boolean }>(authenticateAs(bruno), "get_or_create_dm", {
        p_user_id: ana.id,
        p_group_id: crypto.randomUUID(),
        p_wraps: await testWraps([ana, bruno], [1]),
      });
      expect(second).toMatchObject({ groupId, created: false });
      expect(await wrapCount(groupId, ana.id)).toBe(1);
    });

    it("refuses to create a DM without the other person's wrap", async () => {
      const [ana, bruno] = await createTestUsers(2);
      await registerTestKeys(bruno);
      const code = await rpcErrorCode(authenticateAs(ana), "get_or_create_dm", {
        p_user_id: bruno.id,
        p_group_id: crypto.randomUUID(),
        p_wraps: await testWraps([ana], [1]),
      });
      expect(code).toBe("incomplete_wraps");
    });

    it("opens an existing DM without wraps and asks for a keyring to create one", async () => {
      const [ana, bruno] = await createTestUsers(2);
      await registerTestKeys(bruno);
      const client = authenticateAs(ana);

      expect(await rpcErrorCode(client, "get_or_create_dm", { p_user_id: bruno.id, p_wraps: null })).toBe(
        "keyring_required",
      );
      const groupId = crypto.randomUUID();
      await rpcOk(client, "get_or_create_dm", {
        p_user_id: bruno.id,
        p_group_id: groupId,
        p_wraps: await testWraps([ana, bruno], [1]),
      });
      const opened = await rpcOk<{ groupId: string; created: boolean }>(authenticateAs(bruno), "get_or_create_dm", {
        p_user_id: ana.id,
        p_wraps: null,
      });
      expect(opened).toMatchObject({ groupId, created: false });
    });
  });

  describe("invite links", () => {
    const sealed = `\\x${"ab".repeat(120)}`;
    const linkArgs = (groupId: string, sealedKeyring: string | null) => ({
      p_group_id: groupId,
      p_expires_at: null,
      p_max_uses: null,
      p_sealed_keyring: sealedKeyring,
    });

    it("stores the link-sealed keyring and hands it to anyone holding the token", async () => {
      const [ana] = await createTestUsers(1);
      const groupId = await keyedGroup(ana, "Com link");
      const link = await rpcOk<{ token: string }>(authenticateAs(ana), "create_invite_link", linkArgs(groupId, sealed));
      const preview = await rpcOk<Record<string, unknown>>(anonClient(), "preview_invite_link", {
        p_token: link.token,
      });
      expect(preview).toMatchObject({ valid: true, groupId, currentEpoch: 1, sealedKeyring: sealed });
    });

    it("requires a sealed keyring on every committed link and never previews a keyless one", async () => {
      const [ana] = await createTestUsers(1);
      const keyed = await keyedGroup(ana, "Com chaveiro");
      const { groupId: keyless } = await createGroup(ana, "Sem chaveiro");
      const client = authenticateAs(ana);

      expect(await rpcErrorCode(client, "create_invite_link", linkArgs(keyed, null))).toBe("invalid_argument");
      expect(await rpcErrorCode(client, "create_invite_link", linkArgs(keyless, sealed))).toBe("invalid_argument");
      expect(await rpcErrorCode(client, "create_invite_link", linkArgs(keyless, null))).toBe("invalid_argument");
      const link = await rpcOk<{ token: string }>(client, "create_invite_link", { p_group_id: keyless });
      const preview = await rpcOk<Record<string, unknown>>(client, "preview_invite_link", { p_token: link.token });
      expect(preview).toMatchObject({ valid: false, groupId: null, currentEpoch: null, sealedKeyring: null });
    });

    it("hides the group and the blob once the link is replaced", async () => {
      const [ana] = await createTestUsers(1);
      const groupId = await keyedGroup(ana, "Link trocado");
      const client = authenticateAs(ana);
      const first = await rpcOk<{ token: string }>(client, "create_invite_link", linkArgs(groupId, sealed));
      await rpcOk(client, "create_invite_link", linkArgs(groupId, sealed));
      const preview = await rpcOk<Record<string, unknown>>(anonClient(), "preview_invite_link", {
        p_token: first.token,
      });
      expect(preview).toEqual({
        groupName: null,
        memberCount: null,
        creatorName: null,
        valid: false,
        groupId: null,
        currentEpoch: null,
        sealedKeyring: null,
      });
    });

    it("denies an outsider", async () => {
      const [ana, outsider] = await createTestUsers(2);
      const groupId = await keyedGroup(ana, "Fechado");
      expect(
        await rpcErrorCode(authenticateAs(outsider), "create_invite_link", linkArgs(groupId, sealed)),
      ).toBe("not_a_member");
    });

    it("refuses a new link while the group waits for a new epoch", async () => {
      const [ana] = await createTestUsers(1);
      const groupId = await keyedGroup(ana, "Girando");
      await withPg((db) => db.query("update public.groups set rotation_required_at = now() where id = $1", [groupId]));
      expect(await rpcErrorCode(authenticateAs(ana), "create_invite_link", linkArgs(groupId, sealed))).toBe(
        "epoch_rotation_required",
      );
    });
  });

  describe("departures", () => {
    it("flag rotation and broadcast keyring when a member leaves or is removed", async () => {
      const [ana, bruno, carla, dora] = await createTestUsers(4);
      const groupId = await keyedGroup(ana, "Saídas", [bruno, carla, dora]);
      await acceptInvitation(bruno, groupId);
      await acceptInvitation(carla, groupId);
      const groupBefore = await keyringBroadcasts(`group:${groupId}`);
      const inviteeBefore = await keyringBroadcasts(`user:${dora.id}`);

      await rpcOk(authenticateAs(bruno), "leave_group", { p_group_id: groupId });
      expect(await rotationRequiredAt(groupId)).not.toBeNull();
      expect(await wrapCount(groupId, bruno.id)).toBe(0);
      expect(await wrapCount(groupId, ana.id)).toBe(1);
      expect(await keyringBroadcasts(`group:${groupId}`)).toBeGreaterThan(groupBefore);
      expect(await keyringBroadcasts(`user:${dora.id}`)).toBeGreaterThan(inviteeBefore);

      await rotateTo(ana, groupId, [ana, carla, dora], 2);
      expect(await rotationRequiredAt(groupId)).toBeNull();

      await rpcOk(authenticateAs(ana), "remove_member", { p_group_id: groupId, p_user_id: carla.id });
      expect(await rotationRequiredAt(groupId)).not.toBeNull();
      expect(await wrapCount(groupId, carla.id)).toBe(0);
      expect(await wrapCount(groupId, dora.id)).toBe(2);
    });

    it("flag rotation when an invitee declines", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await keyedGroup(ana, "Recusa", [bruno]);
      await rpcOk(authenticateAs(bruno), "decline_invitation", { p_group_id: groupId });
      expect(await rotationRequiredAt(groupId)).not.toBeNull();
    });

    it("leave no flag on a group without a keyring", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const { groupId } = await createGroup(ana, "Sem chaveiro", [bruno.id]);
      await acceptInvitation(bruno, groupId);
      await rpcOk(authenticateAs(bruno), "leave_group", { p_group_id: groupId });
      expect(await rotationRequiredAt(groupId)).toBeNull();
    });

    it("flag a group even when only invitees remain, so the first to accept rotates", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await keyedGroup(ana, "Só convite", [bruno]);
      await rpcOk(authenticateAs(ana), "leave_group", { p_group_id: groupId });
      expect(await rotationRequiredAt(groupId)).not.toBeNull();
    });

    it("flag a group whose invitation a block drops", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const groupId = await keyedGroup(ana, "Bloqueio", [bruno]);
      const groupBefore = await keyringBroadcasts(`group:${groupId}`);

      await rpcOk(authenticateAs(bruno), "block_user", { p_user_id: ana.id });

      expect(await rotationRequiredAt(groupId)).not.toBeNull();
      expect(await wrapCount(groupId, bruno.id)).toBe(0);
      expect(await keyringBroadcasts(`group:${groupId}`)).toBeGreaterThan(groupBefore);
    });
  });

  describe("keyless overloads", () => {
    it("refuse a keyringed group but keep serving groups without one", async () => {
      const [ana, bruno] = await createTestUsers(2);
      const keyed = await keyedGroup(ana, "Com chaveiro");
      const { groupId: keyless } = await createGroup(ana, "Sem chaveiro");
      const client = authenticateAs(ana);

      expect(await rpcErrorCode(client, "invite_member", { p_group_id: keyed, p_user_id: bruno.id })).toBe(
        "keyring_required",
      );
      expect(await rpcErrorCode(client, "create_invite_link", { p_group_id: keyed })).toBe("keyring_required");

      await rpcOk(client, "invite_member", { p_group_id: keyless, p_user_id: bruno.id });
      await rpcOk(client, "create_invite_link", { p_group_id: keyless });
    });

    it("turn away a link joiner without keys from a keyringed group only", async () => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const keyed = await keyedGroup(ana, "Com chaveiro");
      const { groupId: keyless } = await createGroup(ana, "Sem chaveiro");
      const keyedLink = await rpcOk<{ token: string }>(authenticateAs(ana), "create_invite_link", {
        p_group_id: keyed,
        p_sealed_keyring: `\\x${"ab".repeat(120)}`,
      });
      const keylessLink = await rpcOk<{ token: string }>(authenticateAs(ana), "create_invite_link", {
        p_group_id: keyless,
      });

      expect(await rpcErrorCode(authenticateAs(bruno), "join_via_link", { p_token: keyedLink.token })).toBe(
        "no_account_keys",
      );
      await rpcOk(authenticateAs(bruno), "join_via_link", { p_token: keylessLink.token });

      await registerTestKeys(carla);
      await rpcOk(authenticateAs(carla), "join_via_link", { p_token: keyedLink.token });
      const uses = await withPg((db) =>
        db.query<{ use_count: number }>("select use_count from public.group_invite_links where token = $1", [
          keyedLink.token,
        ]),
      );
      expect(uses.rows[0].use_count).toBe(1);
    });
  });
});
