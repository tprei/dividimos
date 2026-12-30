import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { decodeInviteLink } from "@/groups/infrastructure/invite-wire";
import { inviteLinkArgs } from "@/test/e2ee-actor";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, splitExpense } from "@/test/e2ee-actor-fixtures";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  acceptInvitation,
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectMembershipDenied,
  expectRpcError,
  inviteArgs,
  rpcDecoded,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";

interface MutationAck {
  groupId: string;
  ledgerVersion: number;
  eventId: number | null;
}

type RpcResult<T> = { data: T | null; error: { message: string } | null };

async function rpcOk<T>(client: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as RpcResult<T>;
  if (error) {
    throw new Error(`${fn} failed: ${error.message}`);
  }
  return data as T;
}

async function rpcErrorCode(client: SupabaseClient, fn: string, args: Record<string, unknown> = {}): Promise<string> {
  return expectRpcError(Promise.resolve(client.rpc(fn, args)));
}

async function membershipRows(groupId: string, userId: string): Promise<Array<{ status: string }>> {
  return withPg(async (client) => {
    const result = await client.query<{ status: string }>(
      "select status from public.group_members where group_id = $1 and user_id = $2",
      [groupId, userId],
    );
    return result.rows;
  });
}

async function countRows(query: string, params: unknown[]): Promise<number> {
  return withPg(async (client) => {
    const result = await client.query<{ count: string }>(query, params);
    return Number(result.rows[0].count);
  });
}

/** A dead link must also drop its sealed keyring, so a leaked token opens nothing. */
async function linkIsActive(groupId: string, token: string): Promise<boolean> {
  return withPg(async (client) => {
    const result = await client.query<{ live: boolean }>(
      "select is_active or sealed_keyring is not null as live from public.group_invite_links where group_id = $1 and token = $2",
      [groupId, token],
    );
    return result.rows[0]?.live ?? false;
  });
}

async function createLink(actor: TestUser, groupId: string) {
  const { args, linkKey } = await inviteLinkArgs(await createE2eeActor(actor), groupId);
  const { token } = await rpcDecoded(authenticateAs(actor), "create_invite_link", args, decodeInviteLink);
  return { token, linkKey };
}

async function exclusionCount(groupId: string, userId: string): Promise<number> {
  return countRows(
    "select count(*)::text as count from public.group_member_exclusions where group_id = $1 and user_id = $2",
    [groupId, userId],
  );
}

describe.skipIf(!isIntegrationTestReady)(
  "removed-member credentials — departures kill the invite links and guest tokens the departing member minted",
  () => {
    it("deactivates a removed member's invite link so a sockpuppet cannot join through it", async () => {
      const [alice, bob, carol, sockpuppet] = await createTestUsers(4);
      const aliceClient = authenticateAs(alice);
      const carolClient = authenticateAs(carol);
      const { client: sockpuppetClient } = await createE2eeActor(sockpuppet);

      const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol], name: "Grupo elo removido" });
      const link = await createLink(carol, groupId);

      await rpcOk<MutationAck>(aliceClient, "remove_member", {
        p_group_id: groupId,
        p_user_id: carol.id,
      });

      await expectMembershipDenied(
        () => sockpuppetClient.rpc("join_via_link", { p_token: link.token }),
        "invalid_link",
        groupId,
      );
      await expectMembershipDenied(
        () => carolClient.rpc("join_via_link", { p_token: link.token }),
        "invalid_link",
        groupId,
      );
      expect(await linkIsActive(groupId, link.token)).toBe(false);
      expect(await membershipRows(groupId, sockpuppet.id)).toEqual([]);
    });

    it("deactivates a leaving member's invite link so a sockpuppet cannot join through it", async () => {
      const [alice, bob, sockpuppet] = await createTestUsers(3);
      const bobClient = authenticateAs(bob);
      const { client: sockpuppetClient } = await createE2eeActor(sockpuppet);

      const groupId = await createKeyedGroup({ owner: alice, accepted: [bob], name: "Grupo elo saída" });
      const link = await createLink(bob, groupId);

      await rpcOk<MutationAck>(bobClient, "leave_group", { p_group_id: groupId });

      await expectMembershipDenied(
        () => sockpuppetClient.rpc("join_via_link", { p_token: link.token }),
        "invalid_link",
        groupId,
      );
      expect(await linkIsActive(groupId, link.token)).toBe(false);
      expect(await membershipRows(groupId, sockpuppet.id)).toEqual([]);
    });

    it("revokes a removed member's guest claim token so a sockpuppet cannot claim the guest", async () => {
      const [alice, carol, sockpuppet] = await createTestUsers(3);
      const groupId = await createKeyedGroup({ owner: alice, accepted: [carol], name: "Grupo token removido" });
      const owner = await createE2eeActor(alice);
      const carolActor = await createE2eeActor(carol);
      const guestId = crypto.randomUUID();
      await owner.createExpense(splitExpense(groupId, [alice.id, { guestId, displayName: "Zé" }], [5000, 5000]));
      const issued = await (
        await prepareActorClaim(carolActor, {
          groupId,
          guestId,
          versionNo: 1,
          epoch: 1,
          preview: { displayName: "Zé", expenseTitle: "Almoço", shareCents: 5000 },
        })
      ).send();

      await rpcOk<MutationAck>(authenticateAs(alice), "remove_member", {
        p_group_id: groupId,
        p_user_id: carol.id,
      });

      expect(
        await rpcErrorCode(authenticateAs(sockpuppet), "redeem_ledger_guest_claim", { p_token: issued.token }),
      ).toBe("invalid_token");
      expect(
        await countRows(
          "select count(*)::text as count from guest_credentials.ledger_claim_tokens where guest_id = $1 and (revoked_at is null or sealed_keyring is not null)",
          [guestId],
        ),
      ).toBe(0);
      expect(await membershipRows(groupId, sockpuppet.id)).toEqual([]);
    });

    it("keeps a remaining member's invite link working after another member is removed", async () => {
      const [alice, bob, carol, sockpuppet] = await createTestUsers(4);
      const aliceClient = authenticateAs(alice);
      const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol], name: "Grupo elo alheio" });
      const carolLink = await createLink(carol, groupId);

      await rpcOk<MutationAck>(aliceClient, "remove_member", {
        p_group_id: groupId,
        p_user_id: carol.id,
      });
      expect(await linkIsActive(groupId, carolLink.token)).toBe(false);

      await (await createE2eeActor(alice)).rotate(groupId);
      const bobLink = await createLink(bob, groupId);
      expect(await linkIsActive(groupId, bobLink.token)).toBe(true);

      const joined = await (await createE2eeActor(sockpuppet)).joinByLink(bobLink);
      expect(joined.groupId).toBe(groupId);
      expect((await membershipRows(groupId, sockpuppet.id)).map((row) => row.status)).toEqual(["accepted"]);
    });

    it("revokes every guest claim token when a removal flags rotation, and a reissued token claims after the rotation", async () => {
      const [alice, bob, carol, sockpuppetVictim, sockpuppetJoiner] = await createTestUsers(5);
      const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol], name: "Grupo token alheio" });
      const owner = await createE2eeActor(alice);
      const bobActor = await createE2eeActor(bob);
      const carolActor = await createE2eeActor(carol);
      const joiner = await createE2eeActor(sockpuppetJoiner);
      const zeGuestId = crypto.randomUUID();
      const mariaGuestId = crypto.randomUUID();
      await owner.createExpense(
        splitExpense(
          groupId,
          [alice.id, { guestId: zeGuestId, displayName: "Zé" }, { guestId: mariaGuestId, displayName: "Maria" }],
          [4000, 3000, 3000],
        ),
      );
      const zeCredential = await (
        await prepareActorClaim(carolActor, {
          groupId,
          guestId: zeGuestId,
          versionNo: 1,
          epoch: 1,
          preview: { displayName: "Zé", expenseTitle: "Almoço", shareCents: 3000 },
        })
      ).send();
      const mariaCredential = await (
        await prepareActorClaim(bobActor, {
          groupId,
          guestId: mariaGuestId,
          versionNo: 1,
          epoch: 1,
          preview: { displayName: "Maria", expenseTitle: "Almoço", shareCents: 3000 },
        })
      ).send();

      await rpcOk<MutationAck>(authenticateAs(alice), "remove_member", {
        p_group_id: groupId,
        p_user_id: carol.id,
      });

      const victim = authenticateAs(sockpuppetVictim);
      expect(await rpcErrorCode(victim, "redeem_ledger_guest_claim", { p_token: zeCredential.token })).toBe(
        "invalid_token",
      );
      expect(await rpcErrorCode(victim, "redeem_ledger_guest_claim", { p_token: mariaCredential.token })).toBe(
        "invalid_token",
      );
      expect(
        await countRows(
          "select count(*)::text as count from guest_credentials.ledger_claim_tokens where guest_id = $1 and (revoked_at is null or sealed_keyring is not null)",
          [zeGuestId],
        ),
      ).toBe(0);

      await owner.rotate(groupId);
      const mariaReissued = await (
        await prepareActorClaim(bobActor, {
          groupId,
          guestId: mariaGuestId,
          versionNo: 1,
          epoch: 2,
          preview: { displayName: "Maria", expenseTitle: "Almoço", shareCents: 3000 },
        })
      ).send();

      const ack = await joiner.claimGuest(mariaReissued);
      expect(ack.groupId).toBe(groupId);
      expect((await membershipRows(groupId, sockpuppetJoiner.id)).map((row) => row.status)).toEqual(["accepted"]);
      expect(
        await countRows(
          "select count(*)::text as count from guest_credentials.ledger_claim_tokens where guest_id = $1 and created_by = $2 and revoked_at is null",
          [mariaGuestId, bob.id],
        ),
      ).toBe(1);
    });

    it("keeps the removal happy path and lets the creator re-invite the removed member", async () => {
      const [alice, bob, carol] = await createTestUsers(3);
      const aliceClient = authenticateAs(alice);
      const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol], name: "Grupo recondução" });
      const link = await createLink(carol, groupId);

      await rpcOk<MutationAck>(aliceClient, "remove_member", {
        p_group_id: groupId,
        p_user_id: carol.id,
      });
      expect(await membershipRows(groupId, carol.id)).toEqual([]);
      expect(await exclusionCount(groupId, carol.id)).toBe(1);
      expect(
        await countRows(
          "select count(*)::text as count from public.group_member_departures where group_id = $1 and user_id = $2",
          [groupId, carol.id],
        ),
      ).toBe(1);
      expect(await linkIsActive(groupId, link.token)).toBe(false);

      await rpcDecoded(aliceClient, "invite_member", await inviteArgs(alice, groupId, carol.id), decodeMutationAck);
      expect(await exclusionCount(groupId, carol.id)).toBe(0);
      await acceptInvitation(carol, groupId);
      expect((await membershipRows(groupId, carol.id)).map((row) => row.status)).toEqual(["accepted"]);

      await (await createE2eeActor(alice)).rotate(groupId);
      const newLink = await createLink(carol, groupId);
      expect(await linkIsActive(groupId, newLink.token)).toBe(true);
    });

    it("keeps the leave_group happy path markers unchanged", async () => {
      const [alice, bob] = await createTestUsers(2);
      const bobClient = authenticateAs(bob);

      const groupId = await createKeyedGroup({ owner: alice, accepted: [bob], name: "Grupo saída simples" });

      await rpcOk<MutationAck>(bobClient, "leave_group", { p_group_id: groupId });
      expect(await membershipRows(groupId, bob.id)).toEqual([]);
      expect(
        await countRows(
          "select count(*)::text as count from public.group_member_departures where group_id = $1 and user_id = $2",
          [groupId, bob.id],
        ),
      ).toBe(1);
      expect(await exclusionCount(groupId, bob.id)).toBe(0);
    });
  },
);
