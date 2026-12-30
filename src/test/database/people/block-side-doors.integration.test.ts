import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { decodeInviteLink } from "@/groups/infrastructure/invite-wire";
import { balancesOf } from "@/ledger/domain/group-balances";
import { inviteLinkArgs } from "@/test/e2ee-actor";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpense, lunchExpenseWithGuest, payment } from "@/test/e2ee-actor-fixtures";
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
} from "@/test/integration-helpers";

const claimPreview = { displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 };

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

async function storedOverpayBits(operationId: string): Promise<boolean[]> {
  return withPg(async (client) => {
    const { rows } = await client.query<{ allow_overpay: boolean }>(
      "select allow_overpay from public.ledger_settlements where operation_id = $1",
      [operationId],
    );
    return rows.map((row) => row.allow_overpay);
  });
}

describe.skipIf(!isIntegrationTestReady)("blocked side doors — join paths, settlements, bulk creation oracle", () => {
  it("denies a link join through another member's invite link when the creator blocks the joiner", async () => {
    const [creator, member, joiner] = await createTestUsers(3);
    const creatorClient = authenticateAs(creator);
    const memberClient = authenticateAs(member);
    const { client: joinerClient } = await createE2eeActor(joiner);

    const groupId = await createKeyedGroup({ owner: creator, accepted: [member], name: "Grupo link" });
    await rpcOk(creatorClient, "block_user", { p_user_id: joiner.id });

    const { args } = await inviteLinkArgs(await createE2eeActor(member), groupId);
    const link = await rpcDecoded(memberClient, "create_invite_link", args, decodeInviteLink);
    await expectMembershipDenied(
      () => joinerClient.rpc("join_via_link", { p_token: link.token }),
      "member_excluded",
      groupId,
    );
    expect(await membershipRows(groupId, joiner.id)).toEqual([]);
  });

  it("denies accept_invitation when the creator blocks the invitee, even invited by another member", async () => {
    const [creator, member, invitee] = await createTestUsers(3);
    const creatorClient = authenticateAs(creator);
    const memberClient = authenticateAs(member);
    const inviteeClient = authenticateAs(invitee);

    const groupId = await createKeyedGroup({ owner: creator, accepted: [member], name: "Grupo convite" });
    await rpcOk(creatorClient, "block_user", { p_user_id: invitee.id });

    await rpcDecoded(memberClient, "invite_member", await inviteArgs(member, groupId, invitee.id), decodeMutationAck);
    await expectMembershipDenied(
      () => inviteeClient.rpc("accept_invitation", { p_group_id: groupId }),
      "member_excluded",
      groupId,
    );
    expect(await membershipRows(groupId, invitee.id)).toEqual([{ status: "invited" }]);
  });

  it("denies a guest claim when the creator blocks the claimer and the expense belongs to another member", async () => {
    const [creator, member, claimer] = await createTestUsers(3);
    const creatorClient = authenticateAs(creator);
    const memberActor = await createE2eeActor(member);
    const claimerActor = await createE2eeActor(claimer);

    const groupId = await createKeyedGroup({ owner: creator, accepted: [member], name: "Grupo guest" });
    const guestId = crypto.randomUUID();
    await memberActor.createExpense(lunchExpenseWithGuest({ groupId, payerId: member.id, guestId }));
    const claim = await (
      await prepareActorClaim(memberActor, {
        groupId,
        guestId,
        versionNo: 1,
        epoch: 1,
        preview: claimPreview,
      })
    ).send();

    await rpcOk(creatorClient, "block_user", { p_user_id: claimer.id });

    expect(await rpcErrorCode(claimerActor.client, "redeem_ledger_guest_claim", { p_token: claim.token })).toBe(
      "member_excluded",
    );
    expect(await membershipRows(groupId, claimer.id)).toEqual([]);
  });

  it("refuses uncapped payment across a block without storing it and converges after unblock", async () => {
    const [creditor, debtor, peer, joiner] = await createTestUsers(4);
    const [owner, payer, viewer, newcomer] = await Promise.all([creditor, debtor, peer, joiner].map(createE2eeActor));
    const groupId = await createKeyedGroup({ owner: creditor, accepted: [debtor, peer] });
    await owner.createExpense(lunchExpense(groupId, [creditor.id, debtor.id]));
    await rpcOk(owner.client, "block_user", { p_user_id: debtor.id });

    for (const [from, to] of [
      [payer, owner],
      [owner, payer],
    ] as const) {
      const input = payment({ groupId, fromId: from.userId, toUserId: to.userId, amountCents: 800 });
      await expect(from.recordSettlement({ ...input, allowOverpay: true })).rejects.toMatchObject({
        code: "member_excluded",
      });
      expect(await storedOverpayBits(input.operationId)).toEqual([]);
    }
    const viewers = [owner, payer, viewer];
    for (const fold of await Promise.all(viewers.map((actor) => actor.sync(groupId)))) {
      expect(fold.settlements.size).toBe(0);
      expect(balancesOf(fold)).toHaveLength(2);
    }

    const forged = payment({ groupId, fromId: debtor.id, toUserId: creditor.id, amountCents: 800 });
    const forgedAck = await (await payer.prepareSettlement(forged)).send();
    await withPg((client) =>
      client.query("update public.ledger_settlements set allow_overpay = true where id = $1", [forgedAck.settlementId]),
    );
    for (const fold of await Promise.all(viewers.map((actor) => actor.sync(groupId, forgedAck.ledgerVersion)))) {
      expect(fold.settlements.get(forgedAck.settlementId)).toMatchObject({
        valid: false,
        reason: "overpay_mirror_mismatch",
      });
      expect(balancesOf(fold)).toEqual(
        expect.arrayContaining([
          { kind: "user", participantId: creditor.id, netCents: 800 },
          { kind: "user", participantId: debtor.id, netCents: -800 },
        ]),
      );
    }

    await rpcOk(owner.client, "unblock_user", { p_user_id: debtor.id });
    const uncapped = payment({ groupId, fromId: debtor.id, toUserId: creditor.id, amountCents: 900 });
    await payer.recordSettlement({ ...uncapped, allowOverpay: true });
    expect(await storedOverpayBits(uncapped.operationId)).toEqual([true]);
    await rpcDecoded(owner.client, "invite_member", await inviteArgs(creditor, groupId, joiner.id), decodeMutationAck);
    await acceptInvitation(joiner, groupId);

    const freshFold = await newcomer.sync(groupId);
    expect(balancesOf(freshFold)).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: creditor.id, netCents: -100 },
        { kind: "user", participantId: debtor.id, netCents: 100 },
      ]),
    );
    expect(freshFold.settlements.get(uncapped.settlementId)).toMatchObject({ valid: true });
    expect(freshFold.settlements.get(forgedAck.settlementId)).toMatchObject({
      valid: false,
      reason: "overpay_mirror_mismatch",
    });
    for (const fold of await Promise.all(viewers.map((actor) => actor.sync(groupId)))) {
      expect(fold).toEqual(freshFold);
    }
  });

  it.each([
    ["the creditor blocks the debtor", true],
    ["the debtor blocks the creditor", false],
  ] as const)("lets the debtor pay down a real debt and leave after %s", async (_label, creditorBlocks) => {
    const [creditor, debtor] = await createTestUsers(2);
    const [owner, payer] = await Promise.all([creditor, debtor].map(createE2eeActor));
    const groupId = await createKeyedGroup({ owner: creditor, accepted: [debtor] });
    await owner.createExpense(lunchExpense(groupId, [creditor.id, debtor.id]));

    const [blocker, blocked] = creditorBlocks ? [owner, payer] : [payer, owner];
    await rpcOk(blocker.client, "block_user", { p_user_id: blocked.userId });

    const capped = payment({ groupId, fromId: debtor.id, toUserId: creditor.id, amountCents: 800 });
    await expect(payer.recordSettlement({ ...capped, amountCents: 801 })).rejects.toMatchObject({
      code: "amount_exceeds_debt",
    });
    const ack = await payer.recordSettlement(capped);
    expect(await storedOverpayBits(capped.operationId)).toEqual([false]);
    for (const fold of await Promise.all([owner.sync(groupId, ack.ledgerVersion), payer.sync(groupId)])) {
      expect(balancesOf(fold)).toEqual([]);
      expect(fold.settlements.get(ack.settlementId)).toMatchObject({ valid: true, amountCents: 800 });
    }

    await rpcOk(payer.client, "leave_group", { p_group_id: groupId });
    expect(await membershipRows(groupId, debtor.id)).toEqual([]);
    const after = await owner.sync(groupId);
    expect(after.members.get(debtor.id)).toBe("departed");
    expect(balancesOf(after)).toEqual([]);
  });

  it("keeps the idempotent replay of an existing settlement working across a later block", async () => {
    const [creditor, debtor] = await createTestUsers(2);
    const [owner, payer] = await Promise.all([creditor, debtor].map(createE2eeActor));
    const groupId = await createKeyedGroup({ owner: creditor, accepted: [debtor] });
    await owner.createExpense(lunchExpense(groupId, [creditor.id, debtor.id]));
    const input = payment({ groupId, fromId: debtor.id, toUserId: creditor.id, amountCents: 900 });
    const uncapped = { ...input, allowOverpay: true };
    const first = await payer.recordSettlement(uncapped);

    await rpcOk(owner.client, "block_user", { p_user_id: debtor.id });
    const replay = await payer.recordSettlement(uncapped);
    expect(replay).toEqual({ ...first, eventId: null });
    await expect(payer.recordSettlement(input)).rejects.toMatchObject({ code: "invalid_argument" });
    expect(await storedOverpayBits(input.operationId)).toEqual([true]);
    const fold = await owner.sync(groupId, first.ledgerVersion);
    expect(fold.settlements.get(first.settlementId)).toMatchObject({ valid: true, amountCents: 900 });
  });

  it("keeps ordinary third-party invite and link joins working when nobody is blocked", async () => {
    const [creator, inviter, invitee, linkJoiner] = await createTestUsers(4);
    const inviterClient = authenticateAs(inviter);

    const groupId = await createKeyedGroup({ owner: creator, accepted: [inviter], name: "Grupo aberto" });

    await rpcDecoded(inviterClient, "invite_member", await inviteArgs(inviter, groupId, invitee.id), decodeMutationAck);
    await acceptInvitation(invitee, groupId);

    const { args, linkKey } = await inviteLinkArgs(await createE2eeActor(inviter), groupId);
    const { token } = await rpcDecoded(inviterClient, "create_invite_link", args, decodeInviteLink);
    const joined = await (await createE2eeActor(linkJoiner)).joinByLink({ token, linkKey });
    expect(joined.groupId).toBe(groupId);
    expect((await membershipRows(groupId, invitee.id)).map((row) => row.status)).toEqual(["accepted"]);
    expect((await membershipRows(groupId, linkJoiner.id)).map((row) => row.status)).toEqual(["accepted"]);
  });
});
