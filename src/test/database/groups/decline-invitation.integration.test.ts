import { describe, expect, it } from "vitest";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { decodeLedgerClaimCapability } from "@/groups/infrastructure/invite-wire";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpense, lunchExpenseWithGuest, splitExpense } from "@/test/e2ee-actor-fixtures";
import { anonymousVisitor } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  dmArgs,
  expectRpcError,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

async function queryRows<T extends Record<string, unknown>>(sql: string, params: unknown[]): Promise<T[]> {
  return withPg(async (client) => (await client.query<T>(sql, params)).rows);
}

const claimPreview = { displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 };

async function claimTokenRow(guestId: string) {
  const rows = await queryRows<{
    revoked_at: string | null;
    sealed_keyring: string | null;
    sealed_preview: string | null;
  }>(
    "SELECT revoked_at::text, encode(sealed_keyring, 'hex') AS sealed_keyring, encode(sealed_preview, 'hex') AS sealed_preview " +
      "FROM guest_credentials.ledger_claim_tokens WHERE guest_id = $1",
    [guestId],
  );
  return rows[0];
}

async function openDm(inviter: TestUser, invitee: TestUser): Promise<string> {
  const opened = actorRpcValue(
    await authenticateAs(inviter).rpc("get_or_create_dm", await dmArgs(inviter, invitee.id)),
    decodeMutationAck,
  );
  return opened.groupId;
}

describe.skipIf(!isIntegrationTestReady)("decline_invitation membership facts", () => {
  it("records the departure, retires wraps, flags rotation, and reports the post-trigger version", async () => {
    const [owner, member, invitee] = await createTestUsers(3);
    const [author, observer, invited] = await Promise.all([owner, member, invitee].map(createE2eeActor));
    const groupId = await createKeyedGroup({ owner, accepted: [member], invited: [invitee] });
    const input = splitExpense(groupId, [owner.id, member.id, invitee.id], [1000, 1000, 1000]);
    await author.createExpense(input);
    const before = await observer.history(input.expenseId);
    const versionBefore = await queryRows<{ ledger_version: string }>(
      "SELECT ledger_version::text FROM public.groups WHERE id = $1",
      [groupId],
    );
    const wrapsBefore = await queryRows<{ count: number }>(
      "SELECT count(*)::int AS count FROM public.keyring_wraps WHERE group_id = $1 AND recipient_id = $2",
      [groupId, invitee.id],
    );
    expect(wrapsBefore[0].count).toBeGreaterThan(0);

    const ack = actorRpcValue(
      await invited.client.rpc("decline_invitation", { p_group_id: groupId }),
      decodeMutationAck,
    );
    expect(ack.eventId).toBeNull();

    const state = await queryRows<{
      ledger_version: string;
      rotation_required_at: string | null;
      members: number;
      departures: number;
      wraps: number;
    }>(
      "SELECT g.ledger_version::text, g.rotation_required_at::text, " +
        "(SELECT count(*)::int FROM public.group_members WHERE group_id = g.id AND user_id = $2) AS members, " +
        "(SELECT count(*)::int FROM public.group_member_departures WHERE group_id = g.id AND user_id = $2) AS departures, " +
        "(SELECT count(*)::int FROM public.keyring_wraps WHERE group_id = g.id AND recipient_id = $2) AS wraps " +
        "FROM public.groups g WHERE g.id = $1",
      [groupId, invitee.id],
    );
    expect(Number(state[0].ledger_version)).toBe(ack.ledgerVersion);
    expect(Number(state[0].ledger_version)).toBeGreaterThan(Number(versionBefore[0].ledger_version));
    expect(state[0].rotation_required_at).not.toBeNull();
    expect(state[0].members).toBe(0);
    expect(state[0].departures).toBe(1);
    expect(state[0].wraps).toBe(0);

    expect(await observer.history(input.expenseId)).toEqual(before);
    const netState = await observer.sync(groupId);
    expect(netState.members.get(invitee.id)).toBe("departed");
    expect(netState.expenses.get(input.expenseId)?.current).toMatchObject({ lifecycle: "active", versionNo: 1 });
    await expect(invited.history(input.expenseId)).rejects.toMatchObject({ code: "not_a_member" });
    const { balances } = await expectActorsAgree([author, observer], groupId);
    expect(balances).toHaveLength(3);
    expect(balances).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: owner.id, netCents: 2000 },
        { kind: "user", participantId: member.id, netCents: -1000 },
        { kind: "user", participantId: invitee.id, netCents: -1000 },
      ]),
    );
  });

  it("refuses a repeat, an outsider, and an excluded invitee with stable codes", async () => {
    const [owner, first, second, third] = await createTestUsers(4);
    const [repeat, outsider, excluded] = await Promise.all([first, second, third].map(createE2eeActor));
    const groupId = await createKeyedGroup({ owner, accepted: [], invited: [first, third] });
    await withPg(async (client) => {
      await client.query(
        "INSERT INTO public.group_member_exclusions (group_id, user_id, excluded_by) VALUES ($1, $2, $3)",
        [groupId, third.id, owner.id],
      );
    });

    actorRpcValue(await repeat.client.rpc("decline_invitation", { p_group_id: groupId }), decodeMutationAck);
    expect(await expectRpcError(repeat.client.rpc("decline_invitation", { p_group_id: groupId }))).toBe("not_invited");
    expect(await expectRpcError(outsider.client.rpc("decline_invitation", { p_group_id: groupId }))).toBe(
      "not_invited",
    );
    expect(await expectRpcError(excluded.client.rpc("decline_invitation", { p_group_id: groupId }))).toBe(
      "member_excluded",
    );
  });

  it("deletes an empty pending DM, records the opt-out, and refuses the inviter's reopen", async () => {
    const [inviter, invitee] = await createTestUsers(2);
    const inviterClient = authenticateAs(inviter);
    const groupId = await openDm(inviter, invitee);

    const ack = actorRpcValue(
      await authenticateAs(invitee).rpc("decline_invitation", { p_group_id: groupId }),
      decodeMutationAck,
    );
    expect(ack.eventId).toBeNull();

    const state = await queryRows<{ groups: number; opt_outs: number }>(
      "SELECT (SELECT count(*)::int FROM public.groups WHERE id = $1) AS groups, " +
        "(SELECT count(*)::int FROM public.dm_opt_outs WHERE user_id = $2 AND other_user_id = $3) AS opt_outs",
      [groupId, invitee.id, inviter.id],
    );
    expect(state[0].groups).toBe(0);
    expect(state[0].opt_outs).toBe(1);
    const reopen = await dmArgs(inviter, invitee.id);
    expect(await expectRpcError(inviterClient.rpc("get_or_create_dm", reopen))).toBe("member_excluded");
  });

  it("closes a pending DM with money, keeping the pair group and signed history", async () => {
    const [inviter, invitee] = await createTestUsers(2);
    const owner = await createE2eeActor(inviter);
    const inviterClient = authenticateAs(inviter);
    const groupId = await openDm(inviter, invitee);
    const input = lunchExpense(groupId, [inviter.id, invitee.id]);
    await owner.createExpense(input);
    const before = await owner.history(input.expenseId);

    const ack = actorRpcValue(
      await authenticateAs(invitee).rpc("decline_invitation", { p_group_id: groupId }),
      decodeMutationAck,
    );
    expect(ack.eventId).toBeNull();

    const state = await queryRows<{ dm_closed_at: string | null; expenses: number; opt_outs: number }>(
      "SELECT g.dm_closed_at::text, " +
        "(SELECT count(*)::int FROM public.ledger_expenses WHERE group_id = g.id) AS expenses, " +
        "(SELECT count(*)::int FROM public.dm_opt_outs WHERE user_id = $2 AND other_user_id = $3) AS opt_outs " +
        "FROM public.groups g WHERE g.id = $1",
      [groupId, invitee.id, inviter.id],
    );
    expect(state[0].dm_closed_at).not.toBeNull();
    expect(state[0].expenses).toBe(1);
    expect(state[0].opt_outs).toBe(1);
    expect(await owner.history(input.expenseId)).toEqual(before);
    expect(await expectRpcError(inviterClient.rpc("get_or_create_dm", await dmArgs(inviter, invitee.id)))).toBe(
      "member_excluded",
    );
  });

  it("revokes every sealed guest claim token when a pending DM closes", async () => {
    const [inviter, invitee] = await createTestUsers(2);
    const owner = await createE2eeActor(inviter);
    const groupId = await openDm(inviter, invitee);
    const guestId = crypto.randomUUID();
    const input = lunchExpenseWithGuest({ groupId, payerId: inviter.id, guestId });
    await owner.createExpense(input);
    const issued = await (
      await prepareActorClaim(owner, { groupId, guestId, versionNo: 1, epoch: 1, preview: claimPreview })
    ).send();
    expect(
      actorRpcValue(
        await anonymousVisitor().rpc("resolve_ledger_guest_claim", { p_token: issued.token, p_preview_version: 2 }),
        decodeLedgerClaimCapability,
      ),
    ).toMatchObject({ status: "ready", guestId });

    actorRpcValue(await authenticateAs(invitee).rpc("decline_invitation", { p_group_id: groupId }), decodeMutationAck);

    const token = await claimTokenRow(guestId);
    expect(token?.revoked_at).not.toBeNull();
    expect(token?.sealed_keyring).toBeNull();
    expect(token?.sealed_preview).toBeNull();
    expect(
      actorRpcValue(
        await anonymousVisitor().rpc("resolve_ledger_guest_claim", { p_token: issued.token, p_preview_version: 2 }),
        decodeLedgerClaimCapability,
      ),
    ).toMatchObject({ status: "not_found" });
    const dmState = await queryRows<{ dm_closed_at: string | null }>(
      "SELECT dm_closed_at::text FROM public.groups WHERE id = $1",
      [groupId],
    );
    expect(dmState[0].dm_closed_at).not.toBeNull();
  });
});
