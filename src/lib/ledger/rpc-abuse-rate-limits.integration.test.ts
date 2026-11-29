import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decodeMutationAck } from "@/lib/ledger/decode";
import { decodeLedgerBootstrap } from "@/lib/ledger/decode-group-overview";
import type { ActorPublicKey } from "@/test/e2ee-actor-keyring";
import { isIntegrationTestReady, registerTestUser } from "@/test/integration-setup";
import {
  authenticateAs,
  createGroupArgs,
  createTestUser,
  createTestUsers,
  dmArgs,
  expectMembershipDenied,
  expectRpcError,
  inviteArgs,
  rpcDecoded,
  withPg,
} from "@/test/integration-helpers";

type RpcResult<T> = { data: T | null; error: { message: string } | null };

async function rpcOk<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as RpcResult<T>;
  if (error) {
    throw new Error(`${fn} failed: ${error.message}`);
  }
  return data as T;
}

async function rpcErrorCode(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown> = {},
): Promise<string> {
  return expectRpcError(Promise.resolve(client.rpc(fn, args)));
}

async function createBulkUsers(count: number, prefix: string): Promise<ActorPublicKey[]> {
  return withPg(async (client) => {
    const res = await client.query<{ id: string }>(
      `
      WITH new_users AS (
        INSERT INTO auth.users (
          id, instance_id, aud, role, email, encrypted_password,
          email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
          created_at, updated_at
        )
        SELECT
          gen_random_uuid(),
          '00000000-0000-0000-0000-000000000000',
          'authenticated',
          'authenticated',
          $1 || i || '_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8) || '@test.local',
          'pass',
          now(),
          '{"provider":"email","providers":["email"]}',
          '{"full_name":"Bulk User"}',
          now(),
          now()
        FROM generate_series(1, $2) AS i
        RETURNING id
      )
      SELECT id FROM new_users;
      `,
      [prefix, count],
    );

    const userIds = res.rows.map((r) => r.id);
    for (const id of userIds) registerTestUser(id);
    await client.query(
      `
      UPDATE public.users u
      SET onboarded = true,
          handle = 'h_' || substr(replace(u.id::text, '-', ''), 1, 12)
      WHERE u.id = ANY($1::uuid[])
      `,
      [userIds],
    );
    const { rows } = await client.query<ActorPublicKey>(
      `INSERT INTO public.account_keys (user_id, generation, identity_public_key, encryption_public_key)
       SELECT id, 1, extensions.gen_random_bytes(32), extensions.gen_random_bytes(32)
       FROM unnest($1::uuid[]) AS id
       RETURNING user_id AS "userId", generation, encryption_public_key AS "encryptionPublicRaw"`,
      [userIds],
    );
    return rows.map(({ userId, generation, encryptionPublicRaw }) => ({
      userId, generation, encryptionPublicRaw: new Uint8Array(encryptionPublicRaw),
    }));
  });
}

describe.skipIf(!isIntegrationTestReady)(
  "abuse rate limits and pending invitation bounds",
  () => {
    it("allows 30 group creations per hour and refuses the 31st with group_rate_limited", async () => {
      const creator = await createTestUser();
      const creatorClient = authenticateAs(creator);

      for (let i = 1; i <= 30; i++) {
        const res = await rpcDecoded(creatorClient, "create_group",
          await createGroupArgs(creator, `Group Limit ${i}`), decodeMutationAck);
        expect(res.groupId).toBeDefined();
      }

      const denied = await createGroupArgs(creator, "Group Limit 31");
      await expectMembershipDenied(() => creatorClient.rpc("create_group", denied),
        "group_rate_limited", denied.p_group_id);
    });

    it("allows 100 invites per hour and refuses the 101st with invite_rate_limited", async () => {
      const creator = await createTestUser();
      const creatorClient = authenticateAs(creator);

      const { groupId } = await rpcDecoded(creatorClient, "create_group",
        await createGroupArgs(creator, "Invite Rate Group"), decodeMutationAck);

      const targets = await createBulkUsers(101, "inv_rl_");

      for (const target of targets.slice(0, 100)) {
        const res = await rpcDecoded(creatorClient, "invite_member", await inviteArgs(creator, groupId, target),
          decodeMutationAck);
        expect(res.groupId).toBe(groupId);
      }

      const denied = await inviteArgs(creator, groupId, targets[100]);
      await expectMembershipDenied(() => creatorClient.rpc("invite_member", denied), "invite_rate_limited", groupId);
    });

    it("caps one inviter at 10 pending invites per person while other inviters still reach them", async () => {
      const [victim, attacker, friend] = await createTestUsers(3);
      const attackerClient = authenticateAs(attacker);

      for (let i = 0; i < 10; i += 1) {
        await rpcDecoded(attackerClient, "create_group",
          await createGroupArgs(attacker, `Flood Group ${i + 1}`, [victim.id]), decodeMutationAck);
      }

      const create = await createGroupArgs(attacker, "Flood Group 11", [victim.id]);
      await expectMembershipDenied(() => attackerClient.rpc("create_group", create), "invite_limit", create.p_group_id);

      const { groupId } = await rpcDecoded(attackerClient, "create_group",
        await createGroupArgs(attacker, "Attacker Solo Group"), decodeMutationAck);
      const invite = await inviteArgs(attacker, groupId, victim.id);
      await expectMembershipDenied(() => attackerClient.rpc("invite_member", invite), "invite_limit", groupId);

      const friendGroup = await rpcDecoded(authenticateAs(friend), "create_group",
        await createGroupArgs(friend, "Real Friends", [victim.id]), decodeMutationAck);
      expect(friendGroup.groupId).toBeTruthy();

      const pendingCount = await withPg(async (client) => {
        const result = await client.query<{ count: string }>(
          "select count(*)::text as count from public.group_members where user_id = $1 and status = 'invited'",
          [victim.id],
        );
        return Number(result.rows[0].count);
      });
      expect(pendingCount).toBe(11);
    });

    it("allows 30 messages per 60s in one group (refuses 31st with message_rate_limited) while another group is unaffected", async () => {
      const user = await createTestUser();
      const client = authenticateAs(user);

      const g1 = await rpcDecoded(client, "create_group", await createGroupArgs(user, "Chat Group 1"), decodeMutationAck);
      const g2 = await rpcDecoded(client, "create_group", await createGroupArgs(user, "Chat Group 2"), decodeMutationAck);

      for (let i = 1; i <= 30; i++) {
        const res = await rpcOk<{ id: string }>(client, "send_message", {
          p_client_id: crypto.randomUUID(),
          p_group_id: g1.groupId,
          p_content: `Message ${i}`,
        });
        expect(res.id).toBeDefined();
      }

      const err = await rpcErrorCode(client, "send_message", {
        p_client_id: crypto.randomUUID(),
        p_group_id: g1.groupId,
        p_content: "Message 31",
      });
      expect(err).toBe("message_rate_limited");

      const msgG2 = await rpcOk<{ id: string }>(client, "send_message", {
        p_client_id: crypto.randomUUID(),
        p_group_id: g2.groupId,
        p_content: "Hello Group 2",
      });
      expect(msgG2.id).toBeDefined();
    });

    it("allows 30 new DM pairs per hour, does not count idempotent calls, and refuses the 31st new pair with dm_rate_limited", async () => {
      const user = await createTestUser();
      const client = authenticateAs(user);

      const targets = await createBulkUsers(31, "dm_tgt_");

      for (const target of targets.slice(0, 30)) {
        const res = await rpcDecoded(client, "get_or_create_dm", await dmArgs(user, target), decodeMutationAck);
        expect(res.groupId).toBeDefined();
        expect(res.created).toBe(true);
      }

      const repeat = await rpcDecoded(client, "get_or_create_dm", {
        ...await dmArgs(user, targets[0]), p_wraps: null,
      }, decodeMutationAck);
      expect(repeat.created).toBe(false);

      const denied = await dmArgs(user, targets[30]);
      await expectMembershipDenied(() => client.rpc("get_or_create_dm", denied), "dm_rate_limited", denied.p_group_id);
    });

    it("allows 60 vendor charges per hour and refuses the 61st with charge_rate_limited", async () => {
      const user = await createTestUser();
      const client = authenticateAs(user);

      for (let i = 1; i <= 60; i++) {
        const res = await rpcOk<{ id: string }>(client, "record_vendor_charge", {
          p_amount_cents: 1000 + i,
          p_description: `Charge ${i}`,
        });
        expect(res.id).toBeDefined();
      }

      const err = await rpcErrorCode(client, "record_vendor_charge", {
        p_amount_cents: 9999,
        p_description: "Charge 61",
      });
      expect(err).toBe("charge_rate_limited");
    });

    it("block_user clears pending invites from the blocked user and removes the group from bootstrap", async () => {
      const [attacker, victim] = await createTestUsers(2);
      const attackerClient = authenticateAs(attacker);
      const victimClient = authenticateAs(victim);

      const { groupId } = await rpcDecoded(attackerClient, "create_group",
        await createGroupArgs(attacker, "Phishing Attack Group", [victim.id]), decodeMutationAck);

      const invitedCountBefore = await withPg(async (client) => {
        const res = await client.query<{ count: string }>(
          "select count(*)::text as count from public.group_members where group_id = $1 and user_id = $2 and status = 'invited'",
          [groupId, victim.id],
        );
        return Number(res.rows[0].count);
      });
      expect(invitedCountBefore).toBe(1);

      const bootBefore = await rpcDecoded(victimClient, "bootstrap_ledger", {}, decodeLedgerBootstrap);
      expect(bootBefore.groups.some((g) => g.group.id === groupId)).toBe(true);

      await rpcOk(victimClient, "block_user", { p_user_id: attacker.id });

      const invitedCountAfter = await withPg(async (client) => {
        const res = await client.query<{ count: string }>(
          "select count(*)::text as count from public.group_members where group_id = $1 and user_id = $2",
          [groupId, victim.id],
        );
        return Number(res.rows[0].count);
      });
      expect(invitedCountAfter).toBe(0);

      const bootAfter = await rpcDecoded(victimClient, "bootstrap_ledger", {}, decodeLedgerBootstrap);
      expect(bootAfter.groups.some((g) => g.group.id === groupId)).toBe(false);
    });

    it("block_user keeps an invitation that already names the blocker on a bill, so decline can convert the share", async () => {
      const [attacker, victim] = await createTestUsers(2);
      const attackerClient = authenticateAs(attacker);
      const victimClient = authenticateAs(victim);

      const { groupId } = await rpcOk<{ groupId: string }>(attackerClient, "create_group", {
        p_name: "Conta com convite",
        p_member_ids: [victim.id],
      });
      await rpcOk(attackerClient, "create_expense", {
        p_client_id: crypto.randomUUID(),
        p_group_id: groupId,
        p_occurred_on: new Date().toISOString().slice(0, 10),
        p_title: "Jantar",
        p_merchant_name: null,
        p_expense_type: "single_amount",
        p_total_cents: 1000,
        p_service_fee_bps: 0,
        p_fixed_fee_cents: 0,
        p_chave_acesso: null,
        p_payload: {
          items: [],
          participants: [
            { kind: "user", userId: attacker.id },
            { kind: "user", userId: victim.id },
          ],
          shares: [0, 1000],
          payers: [{ participantIndex: 0, amountCents: 1000 }],
          itemAssignments: null,
        },
      });

      await rpcOk(victimClient, "block_user", { p_user_id: attacker.id });

      const membership = await withPg(async (client) => {
        const res = await client.query<{ status: string }>(
          "select status::text as status from public.group_members where group_id = $1 and user_id = $2",
          [groupId, victim.id],
        );
        return res.rows;
      });
      expect(membership).toEqual([{ status: "invited" }]);

      await rpcOk(victimClient, "decline_invitation", { p_group_id: groupId });

      const victimBalance = await withPg(async (client) => {
        const res = await client.query<{ count: string }>(
          "select count(*)::text as count from public.group_balances where group_id = $1 and kind = 'user' and participant_id = $2",
          [groupId, victim.id],
        );
        return Number(res.rows[0].count);
      });
      expect(victimBalance).toBe(0);
    });

    it("keeps a pending DM intact across block and unblock so the DM works again", async () => {
      const [opener, invitee] = await createTestUsers(2);
      const openerClient = authenticateAs(opener);
      const inviteeClient = authenticateAs(invitee);

      const dm = await rpcDecoded(openerClient, "get_or_create_dm", await dmArgs(opener, invitee.id), decodeMutationAck);
      await rpcOk(inviteeClient, "block_user", { p_user_id: opener.id });
      await rpcOk(inviteeClient, "unblock_user", { p_user_id: opener.id });

      const reopened = await rpcDecoded(inviteeClient, "get_or_create_dm", {
        ...await dmArgs(invitee, opener.id), p_wraps: null,
      }, decodeMutationAck);
      expect(reopened.groupId).toBe(dm.groupId);
      await rpcOk(inviteeClient, "accept_invitation", { p_group_id: dm.groupId });
      const sent = await rpcOk<{ id: string }>(inviteeClient, "send_message", {
        p_client_id: crypto.randomUUID(),
        p_group_id: dm.groupId,
        p_content: "voltei",
      });
      expect(sent.id).toBeDefined();
    });

    it("does not spend the chat budget on idempotent retries of a stored message", async () => {
      const user = await createTestUser();
      const client = authenticateAs(user);
      const { groupId } = await rpcDecoded(client, "create_group", await createGroupArgs(user, "Retry"), decodeMutationAck);
      const clientId = crypto.randomUUID();
      for (let i = 0; i < 40; i += 1) {
        await rpcOk<{ id: string }>(client, "send_message", {
          p_client_id: clientId,
          p_group_id: groupId,
          p_content: "mesma mensagem",
        });
      }
      const fresh = await rpcOk<{ id: string }>(client, "send_message", {
        p_client_id: crypto.randomUUID(),
        p_group_id: groupId,
        p_content: "nova",
      });
      expect(fresh.id).toBeDefined();
    });
  },
);
