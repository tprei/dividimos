import { describe, expect, it } from "vitest";
import { userNetCents } from "@/ledger/domain/group-balances";
import type { DecryptedFact, DecryptedMembership } from "@/ledger/domain/facts";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, splitExpense } from "@/test/e2ee-actor-fixtures";
import { authenticateAs, createE2eeActor, createTestUsers, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { referenceBalances, referenceFold } from "@/test/oracle/reference-fold";
import type { BalanceRow } from "@/ledger/domain/balances";

type TestUser = Parameters<typeof authenticateAs>[0];

const preview = { displayName: "Convidada", expenseTitle: "Almoço", shareCents: 400 };

function sortedRows(rows: readonly BalanceRow[]): BalanceRow[] {
  return [...rows].sort((a, b) => `${a.kind}:${a.participantId}`.localeCompare(`${b.kind}:${b.participantId}`));
}

async function leave(user: TestUser, groupId: string): Promise<void> {
  const { error } = await authenticateAs(user).rpc("leave_group", { p_group_id: groupId });
  expect(error).toBeNull();
}

async function versionNumbers(owner: E2eeActor, expenseId: string): Promise<number[]> {
  const { versions } = await owner.history(expenseId);
  return versions.map((version) => version.versionNo);
}

async function oracleBalances(
  groupId: string,
  owner: E2eeActor,
  expenseIds: readonly string[],
): Promise<BalanceRow[]> {
  const histories = await Promise.all(expenseIds.map((expenseId) => owner.history(expenseId)));
  const memberships = await withPg((pg) =>
    pg.query<{ seq: string; user_id: string; change: DecryptedMembership["change"]; created_at: Date }>(
      "SELECT seq, user_id, change, created_at FROM public.ledger_membership_facts WHERE group_id = $1",
      [groupId],
    ),
  );
  const claims = await withPg((pg) =>
    pg.query<{ seq: string; guest_id: string; user_id: string; created_at: Date }>(
      `SELECT claimed_seq AS seq, id AS guest_id, claimed_by AS user_id, claimed_at AS created_at
       FROM public.ledger_guests WHERE group_id = $1 AND claimed_seq IS NOT NULL`,
      [groupId],
    ),
  );
  const facts: DecryptedFact[] = [
    ...histories.flatMap((history) => history.versions),
    ...memberships.rows.map(
      (row): DecryptedFact => ({
        kind: "membership",
        seq: Number(row.seq),
        groupId,
        userId: row.user_id,
        change: row.change,
        createdAt: new Date(row.created_at).toISOString(),
      }),
    ),
    ...claims.rows.map(
      (row): DecryptedFact => ({
        kind: "guest_claim",
        seq: Number(row.seq),
        groupId,
        guestId: row.guest_id,
        userId: row.user_id,
        createdAt: new Date(row.created_at).toISOString(),
      }),
    ),
  ].sort((a, b) => a.seq - b.seq);
  return referenceBalances(referenceFold(groupId, facts));
}

describe.skipIf(!isIntegrationTestReady)("departed member and guest balances against the oracle", () => {
  it("keeps a departed member's frozen debt and moves a guest's debt to the claimer, matching the oracle at each step", async () => {
    const [ana, bruno, claimant] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const owner = await createE2eeActor(ana);
    const guestId = crypto.randomUUID();
    const bill = splitExpense(groupId, [ana.id, bruno.id, { guestId, displayName: "Convidada" }], [400, 400, 400]);
    await owner.createExpense(bill);

    const beforeLeave = await expectActorsAgree([owner], groupId);
    expect(sortedRows(beforeLeave.balances)).toEqual(
      sortedRows(await oracleBalances(groupId, owner, [bill.expenseId])),
    );
    expect(userNetCents(beforeLeave.balances, ana.id)).toBe(800);
    expect(userNetCents(beforeLeave.balances, bruno.id)).toBe(-400);
    expect(beforeLeave.balances).toContainEqual({ kind: "guest", participantId: guestId, netCents: -400 });

    await leave(bruno, groupId);
    const epoch = await owner.rotate(groupId);
    const afterLeave = await expectActorsAgree([owner], groupId);
    expect(sortedRows(afterLeave.balances)).toEqual(
      sortedRows(await oracleBalances(groupId, owner, [bill.expenseId])),
    );
    expect(userNetCents(afterLeave.balances, bruno.id)).toBe(-400);

    const credential = await (
      await prepareActorClaim(owner, { groupId, guestId, versionNo: 1, epoch, preview })
    ).send();
    const guestClaimant = await createE2eeActor(claimant);
    await guestClaimant.claimGuest(credential);

    const afterClaim = await expectActorsAgree([owner, guestClaimant], groupId);
    expect(sortedRows(afterClaim.balances)).toEqual(
      sortedRows(await oracleBalances(groupId, owner, [bill.expenseId])),
    );
    expect(userNetCents(afterClaim.balances, ana.id)).toBe(800);
    expect(userNetCents(afterClaim.balances, bruno.id)).toBe(-400);
    expect(userNetCents(afterClaim.balances, claimant.id)).toBe(-400);
    expect(afterClaim.balances.some((row) => row.kind === "guest")).toBe(false);
    expect(afterClaim.balances.reduce((sum, row) => sum + row.netCents, 0)).toBe(0);
  });

  it("accepts an edit after departure that keeps the departed member's share and leaves their frozen net unchanged", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const owner = await createE2eeActor(ana);
    const bill = splitExpense(groupId, [ana.id, bruno.id, carla.id], [400, 400, 400]);
    await owner.createExpense(bill);
    await leave(bruno, groupId);
    await owner.rotate(groupId);

    await owner.editExpense({
      groupId,
      expenseId: bill.expenseId,
      expectedVersionNo: 1,
      header: { ...bill.header, title: "Almoço revisado" },
      payload: bill.payload,
    });
    expect(await versionNumbers(owner, bill.expenseId)).toEqual([1, 2]);

    const { balances } = await expectActorsAgree([owner], groupId);
    expect(sortedRows(balances)).toEqual(sortedRows(await oracleBalances(groupId, owner, [bill.expenseId])));
    expect(userNetCents(balances, ana.id)).toBe(800);
    expect(userNetCents(balances, bruno.id)).toBe(-400);
    expect(userNetCents(balances, carla.id)).toBe(-400);
  });

  it("refuses an edit that raises a departed member's share, with no new version stored and the frozen net unchanged", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const owner = await createE2eeActor(ana);
    const bill = splitExpense(groupId, [ana.id, bruno.id, carla.id], [400, 400, 400]);
    await owner.createExpense(bill);
    await leave(bruno, groupId);
    await owner.rotate(groupId);

    const raised = splitExpense(groupId, [ana.id, bruno.id, carla.id], [400, 600, 200]);
    await expect(
      owner.editExpense({
        groupId,
        expenseId: bill.expenseId,
        expectedVersionNo: 1,
        header: bill.header,
        payload: raised.payload,
      }),
    ).rejects.toMatchObject({ code: "former_member_balance" });

    expect(await versionNumbers(owner, bill.expenseId)).toEqual([1]);
    const { balances } = await expectActorsAgree([owner], groupId);
    expect(sortedRows(balances)).toEqual(sortedRows(await oracleBalances(groupId, owner, [bill.expenseId])));
    expect(userNetCents(balances, ana.id)).toBe(800);
    expect(userNetCents(balances, bruno.id)).toBe(-400);
  });

  it("refuses an edit that adds a departed member as a new participant, with no new version stored", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const owner = await createE2eeActor(ana);
    const bill = splitExpense(groupId, [ana.id, carla.id], [600, 600]);
    await owner.createExpense(bill);
    await leave(bruno, groupId);
    await owner.rotate(groupId);

    const addingBruno = splitExpense(groupId, [ana.id, carla.id, bruno.id], [400, 400, 400]);
    await expect(
      owner.editExpense({
        groupId,
        expenseId: bill.expenseId,
        expectedVersionNo: 1,
        header: bill.header,
        payload: addingBruno.payload,
      }),
    ).rejects.toMatchObject({ code: "participant_not_member" });

    expect(await versionNumbers(owner, bill.expenseId)).toEqual([1]);
    const { balances } = await expectActorsAgree([owner], groupId);
    expect(sortedRows(balances)).toEqual(sortedRows(await oracleBalances(groupId, owner, [bill.expenseId])));
    expect(userNetCents(balances, ana.id)).toBe(600);
    expect(userNetCents(balances, carla.id)).toBe(-600);
    expect(userNetCents(balances, bruno.id)).toBe(0);
  });

  it("refuses a second claim on an already claimed guest and keeps the first claimant's debt", async () => {
    const [ana, bruno, claimant, intruder] = await createTestUsers(4);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const owner = await createE2eeActor(ana);
    const guestId = crypto.randomUUID();
    const bill = splitExpense(groupId, [ana.id, bruno.id, { guestId, displayName: "Convidada" }], [400, 400, 400]);
    await owner.createExpense(bill);

    const credential = await (
      await prepareActorClaim(owner, { groupId, guestId, versionNo: 1, epoch: 1, preview })
    ).send();
    const firstClaimant = await createE2eeActor(claimant);
    await firstClaimant.claimGuest(credential);

    const secondClaimant = await createE2eeActor(intruder);
    await expect(secondClaimant.claimGuest(credential)).rejects.toMatchObject({ code: "already_claimed" });

    const guestRow = await withPg((pg) =>
      pg.query<{ claimed_by: string }>("SELECT claimed_by FROM public.ledger_guests WHERE id = $1", [guestId]),
    );
    expect(guestRow.rows).toEqual([{ claimed_by: claimant.id }]);
    const intruderMembership = await withPg((pg) =>
      pg.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM public.group_members WHERE group_id = $1 AND user_id = $2",
        [groupId, intruder.id],
      ),
    );
    expect(intruderMembership.rows).toEqual([{ count: 0 }]);

    const { balances } = await expectActorsAgree([owner, firstClaimant], groupId);
    expect(sortedRows(balances)).toEqual(sortedRows(await oracleBalances(groupId, owner, [bill.expenseId])));
    expect(userNetCents(balances, claimant.id)).toBe(-400);
    expect(balances.some((row) => row.kind === "guest")).toBe(false);
  });
});
