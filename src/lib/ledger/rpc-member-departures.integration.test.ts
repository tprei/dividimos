import { describe, it, expect } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { decodeMutationAck } from "@/lib/ledger/decode";
import { userNetCents } from "@/lib/ledger/facts/fold";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, payment, splitExpense } from "@/test/e2ee-actor-fixtures";
import {
  acceptInvitation,
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  inviteArgs,
  rpcDecoded,
  withPg,
} from "@/test/integration-helpers";
import { assertLedgerInvariantsAfterEach } from "@/test/ledger-invariants";

assertLedgerInvariantsAfterEach();

interface MutationAck {
  groupId: string;
  ledgerVersion: number;
  eventId: number | null;
}

async function rpc<T>(
  client: SupabaseClient,
  fn: string,
  args: Record<string, unknown> = {},
): Promise<T> {
  const { data, error } = (await client.rpc(fn, args)) as {
    data: T | null;
    error: { message: string } | null;
  };
  if (error) {
    throw new Error(`RPC ${fn} failed: ${error.message}`);
  }
  return data as T;
}

function departureCount(groupId: string, userId: string): Promise<number> {
  return withPg(async (pg) => {
    const { rows } = await pg.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM public.group_member_departures WHERE group_id = $1 AND user_id = $2",
      [groupId, userId],
    );
    return rows[0].count;
  });
}

type GroupEventRow = {
  kind: string;
  actor_id: string | null;
  subject_user_id: string | null;
  expense_id: string | null;
  settlement_id: string | null;
  ledger_expense_id: string | null;
  ledger_settlement_id: string | null;
  ledger_seq: string | null;
};

function groupEventRows(groupId: string, kind: string): Promise<GroupEventRow[]> {
  return withPg(async (pg) => {
    const { rows } = await pg.query<GroupEventRow>(
      "SELECT kind, actor_id, subject_user_id, expense_id, settlement_id, ledger_expense_id, ledger_settlement_id, ledger_seq FROM public.group_events WHERE group_id = $1 AND kind = $2",
      [groupId, kind],
    );
    return rows;
  });
}

describe.skipIf(!isIntegrationTestReady)(
  "former-member departure guard integration tests",
  () => {
    describe("a pending invitation naming a departed member is declinable again", () => {
      it("declines the payer invitee keeping their signed share on the bill", async () => {
        const [mallory, victim, frank] = await createTestUsers(3);
        const groupId = await createKeyedGroup({
          owner: mallory,
          accepted: [frank],
          invited: [victim],
          name: "Armadilha",
        });
        const author = await createE2eeActor(mallory);

        const billWithVictimAsPayer = splitExpense(
          groupId,
          [mallory.id, victim.id, frank.id],
          [0, 0, 100],
        );
        billWithVictimAsPayer.payload.payers = [{ participantIndex: 1, amountCents: 100 }];
        await author.createExpense(billWithVictimAsPayer);
        const frankPaysMallory = splitExpense(groupId, [mallory.id, frank.id], [100, 0]);
        frankPaysMallory.payload.payers = [{ participantIndex: 1, amountCents: 100 }];
        await author.createExpense(frankPaysMallory);
        const { balances: before } = await expectActorsAgree([author], groupId);
        expect(before.map((row) => row.participantId)).not.toContain(frank.id);
        expect(userNetCents(before, victim.id)).toBe(100);
        expect(userNetCents(before, mallory.id)).toBe(-100);

        await rpc(authenticateAs(frank), "leave_group", { p_group_id: groupId });
        expect(await departureCount(groupId, frank.id)).toBe(1);
        await author.rotate(groupId);

        await author.createExpense(
          splitExpense(groupId, [mallory.id, victim.id], [50000000, 49999999]),
        );

        const billBeforeDecline = await author.history(billWithVictimAsPayer.expenseId);
        const ack = await rpc<MutationAck>(authenticateAs(victim), "decline_invitation", {
          p_group_id: groupId,
        });
        expect(ack.groupId).toBe(groupId);
        expect(await author.history(billWithVictimAsPayer.expenseId)).toEqual(billBeforeDecline);

        const victimMembership = await withPg((pg) =>
          pg.query<{ count: number }>(
            "SELECT count(*)::int AS count FROM public.group_members WHERE group_id = $1 AND user_id = $2",
            [groupId, victim.id],
          ),
        );
        expect(victimMembership.rows[0].count).toBe(0);
        const { balances } = await expectActorsAgree([author], groupId);
        expect(userNetCents(balances, victim.id)).toBe(-49999899);
        expect(userNetCents(balances, mallory.id)).toBe(49999899);
        expect(balances.some((row) => row.kind === "guest")).toBe(false);

        const payerBill = (await author.sync(groupId)).expenses.get(
          billWithVictimAsPayer.expenseId,
        )?.current;
        expect(payerBill).toMatchObject({ lifecycle: "active", versionNo: 1 });
      });
    });

    describe("re-invitation does not disarm the guard", () => {
      it("refuses void, share-raising edit, and new bill until the former member accepts again", async () => {
        const [alice, bob] = await createTestUsers(2);
        const cAlice = authenticateAs(alice);
        const cBob = authenticateAs(bob);
        const groupId = await createKeyedGroup({
          owner: alice,
          accepted: [bob],
          name: "Guarda reconvite",
        });
        const aliceActor = await createE2eeActor(alice);
        const bobActor = await createE2eeActor(bob);

        const bill = splitExpense(groupId, [alice.id, bob.id], [300, 300]);
        await aliceActor.createExpense(bill);
        const settlement = payment({
          groupId,
          fromId: bob.id,
          toUserId: alice.id,
          amountCents: 300,
        });
        await bobActor.recordSettlement(settlement);
        expect((await expectActorsAgree([aliceActor], groupId)).balances).toHaveLength(0);

        await rpc(cBob, "leave_group", { p_group_id: groupId });
        await aliceActor.rotate(groupId);
        await rpcDecoded(
          cAlice,
          "invite_member",
          await inviteArgs(alice, groupId, bob.id),
          decodeMutationAck,
        );

        await expect(
          aliceActor.voidSettlement({ groupId, settlementId: settlement.settlementId }),
        ).rejects.toMatchObject({ code: "former_member_balance" });
        await expect(
          aliceActor.editExpense({
            groupId,
            expenseId: bill.expenseId,
            expectedVersionNo: 1,
            header: bill.header,
            payload: splitExpense(groupId, [alice.id, bob.id], [0, 600]).payload,
          }),
        ).rejects.toMatchObject({ code: "former_member_balance" });
        await expect(
          aliceActor.createExpense(splitExpense(groupId, [alice.id, bob.id], [200, 200])),
        ).rejects.toMatchObject({ code: "former_member_balance" });

        const state = await aliceActor.sync(groupId);
        expect(state.expenses.get(bill.expenseId)?.current).toMatchObject({
          lifecycle: "active",
          versionNo: 1,
        });
        expect(state.settlements.get(settlement.settlementId)).toMatchObject({ voided: false });

        await acceptInvitation(bob, groupId);
        const ack = await aliceActor.createExpense(
          splitExpense(groupId, [alice.id, bob.id], [200, 200]),
        );
        expect(ack.expenseId).toBeTruthy();
        const { balances } = await expectActorsAgree([aliceActor], groupId);
        expect(userNetCents(balances, alice.id)).toBe(200);
        expect(userNetCents(balances, bob.id)).toBe(-200);
      });
    });

    describe("fresh pending invitee decline", () => {
      it("keeps the bill active with the invitee's signed share", async () => {
        const [creator, invitee] = await createTestUsers(2);
        const groupId = await createKeyedGroup({
          owner: creator,
          accepted: [],
          invited: [invitee],
          name: "Recusa simples",
        });
        const author = await createE2eeActor(creator);
        const bill = splitExpense(groupId, [creator.id, invitee.id], [3000, 3000]);
        await author.createExpense(bill);
        const { balances: before } = await expectActorsAgree([author], groupId);
        expect(userNetCents(before, invitee.id)).toBe(-3000);

        const ack = await rpc<MutationAck>(authenticateAs(invitee), "decline_invitation", {
          p_group_id: groupId,
        });
        expect(ack.groupId).toBe(groupId);

        const { balances } = await expectActorsAgree([author], groupId);
        expect(userNetCents(balances, invitee.id)).toBe(-3000);
        expect(userNetCents(balances, creator.id)).toBe(3000);
        expect(balances.some((row) => row.kind === "guest")).toBe(false);

        const billState = (await author.sync(groupId)).expenses.get(bill.expenseId)?.current;
        expect(billState).toMatchObject({ lifecycle: "active", versionNo: 1 });
      });
    });

    describe("payer-decliner with no departed members", () => {
      it("keeps the bill active and the payer's credit in place", async () => {
        const [owner, payer] = await createTestUsers(2);
        const groupId = await createKeyedGroup({
          owner,
          accepted: [],
          invited: [payer],
          name: "Pagante recusa",
        });
        const author = await createE2eeActor(owner);
        const bill = splitExpense(groupId, [owner.id, payer.id], [1000, 1000]);
        bill.payload.payers = [{ participantIndex: 1, amountCents: 2000 }];
        await author.createExpense(bill);

        const ack = await rpc<MutationAck>(authenticateAs(payer), "decline_invitation", {
          p_group_id: groupId,
        });
        expect(ack.groupId).toBe(groupId);

        const billState = (await author.sync(groupId)).expenses.get(bill.expenseId)?.current;
        expect(billState).toMatchObject({ lifecycle: "active", versionNo: 1 });
        const payerMembership = await withPg((pg) =>
          pg.query<{ count: number }>(
            "SELECT count(*)::int AS count FROM public.group_members WHERE group_id = $1 AND user_id = $2",
            [groupId, payer.id],
          ),
        );
        expect(payerMembership.rows[0].count).toBe(0);
        const { balances } = await expectActorsAgree([author], groupId);
        expect(userNetCents(balances, payer.id)).toBe(1000);
        expect(userNetCents(balances, owner.id)).toBe(-1000);
      });
    });

    describe("decliner who is themself a reinvited former member", () => {
      it("succeeds and leaves the settled history untouched", async () => {
        const [creator, member] = await createTestUsers(2);
        const cMember = authenticateAs(member);
        const groupId = await createKeyedGroup({
          owner: creator,
          accepted: [member],
          name: "Recusa protegida",
        });
        const author = await createE2eeActor(creator);
        const bill = splitExpense(groupId, [creator.id, member.id], [2000, 2000]);
        await author.createExpense(bill);
        const memberActor = await createE2eeActor(member);
        await memberActor.recordSettlement(
          payment({ groupId, fromId: member.id, toUserId: creator.id, amountCents: 2000 }),
        );
        expect((await expectActorsAgree([author], groupId)).balances).toHaveLength(0);

        await rpc(cMember, "leave_group", { p_group_id: groupId });
        await rpcDecoded(
          authenticateAs(creator),
          "invite_member",
          await inviteArgs(creator, groupId, member.id),
          decodeMutationAck,
        );

        const ack = await rpc<MutationAck>(authenticateAs(member), "decline_invitation", {
          p_group_id: groupId,
        });
        expect(ack.groupId).toBe(groupId);

        const membership = await withPg(async (pg) => {
          const { rows } = await pg.query<{ count: number; departures: number }>(
            "SELECT (SELECT count(*)::int FROM public.group_members WHERE group_id = $1 AND user_id = $2) AS count, " +
              "(SELECT count(*)::int FROM public.group_member_departures WHERE group_id = $1 AND user_id = $2) AS departures",
            [groupId, member.id],
          );
          return rows[0];
        });
        expect(membership).toEqual({ count: 0, departures: 1 });
        expect((await author.sync(groupId)).expenses.get(bill.expenseId)?.current).toMatchObject({
          lifecycle: "active",
          versionNo: 1,
        });
        expect((await expectActorsAgree([author], groupId)).balances).toHaveLength(0);
      });
    });

    describe("group_member_departures RLS", () => {
      it("denies anon and authenticated clients direct access", async () => {
        const [user] = await createTestUsers(1);
        const anonClient = createClient(
          process.env.NEXT_PUBLIC_SUPABASE_URL!,
          process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
          { auth: { persistSession: false, autoRefreshToken: false } },
        );
        const authedClient = createClient(
          process.env.NEXT_PUBLIC_SUPABASE_URL!,
          process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
          {
            global: { headers: { Authorization: `Bearer ${user.accessToken}` } },
            auth: { persistSession: false, autoRefreshToken: false },
          },
        );

        const anonErr = await expectRpcError(
          anonClient.from("group_member_departures").select("*"),
        );
        expect(anonErr).toMatch(/permission denied for table group_member_departures/);

        const authedErr = await expectRpcError(
          authedClient.from("group_member_departures").select("*"),
        );
        expect(authedErr).toMatch(/permission denied for table group_member_departures/);
      });
    });

    describe("departure markers", () => {
      it("are written by leave_group and remove_member and survive re-acceptance", async () => {
        const [creator, leaver, remover, removed] = await createTestUsers(4);
        const cRemover = authenticateAs(remover);

        const leftGroupId = await createKeyedGroup({
          owner: creator,
          accepted: [leaver],
          name: "Marcador saída",
        });
        await rpc(authenticateAs(leaver), "leave_group", { p_group_id: leftGroupId });
        expect(await departureCount(leftGroupId, leaver.id)).toBe(1);
        const author = await createE2eeActor(creator);
        await author.rotate(leftGroupId);

        await rpcDecoded(
          authenticateAs(creator),
          "invite_member",
          await inviteArgs(creator, leftGroupId, leaver.id),
          decodeMutationAck,
        );
        await acceptInvitation(leaver, leftGroupId);
        expect(await departureCount(leftGroupId, leaver.id)).toBe(1);

        const ack = await author.createExpense(
          splitExpense(leftGroupId, [creator.id, leaver.id], [1000, 1000]),
        );
        expect(ack.expenseId).toBeTruthy();
        const { balances } = await expectActorsAgree([author], leftGroupId);
        expect(userNetCents(balances, creator.id)).toBe(1000);
        expect(userNetCents(balances, leaver.id)).toBe(-1000);

        const removedGroupId = await createKeyedGroup({
          owner: remover,
          accepted: [removed],
          name: "Marcador remoção",
        });
        await rpc(cRemover, "remove_member", {
          p_group_id: removedGroupId,
          p_user_id: removed.id,
        });
        expect(await departureCount(removedGroupId, removed.id)).toBe(1);

        expect(await groupEventRows(leftGroupId, "member_left")).toEqual([
          {
            kind: "member_left",
            actor_id: leaver.id,
            subject_user_id: leaver.id,
            expense_id: null,
            settlement_id: null,
            ledger_expense_id: null,
            ledger_settlement_id: null,
            ledger_seq: null,
          },
        ]);
        expect(await groupEventRows(removedGroupId, "member_removed")).toEqual([
          {
            kind: "member_removed",
            actor_id: remover.id,
            subject_user_id: removed.id,
            expense_id: null,
            settlement_id: null,
            ledger_expense_id: null,
            ledger_settlement_id: null,
            ledger_seq: null,
          },
        ]);
      });
    });
  },
);
