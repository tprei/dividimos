import { describe, it, expect } from "vitest";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  createTestUsers,
  authenticateAs,
  createE2eeActor,
  dmArgs,
  equalSplitPayload,
  expectRpcError,
  withPg,
} from "@/test/integration-helpers";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { decodeLedgerClaimCapability } from "@/groups/infrastructure/invite-wire";
import { readFixtureBootstrap } from "@/test/chat-fixture";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpenseWithGuest } from "@/test/e2ee-actor-fixtures";
import { anonymousVisitor } from "@/test/e2ee-actor-room";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";

describe.skipIf(!isIntegrationTestReady)("Phase 1 ledger guest claim RPCs integration tests", () => {
  it("keeps replacing the token past the second issue: each issue retires every predecessor", async () => {
    const [ana, carla] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const owner = await createE2eeActor(ana);
    const claimant = await createE2eeActor(carla);
    const { issue } = await guestOnBill(owner, groupId, [ana.id]);
    const prepared = await prepareActorClaim(owner, issue);
    const first = await prepared.send();
    const second = await prepared.send();
    const third = await prepared.send();

    for (const dead of [first.token, second.token]) {
      expect(await resolveLedgerClaim(dead)).toEqual({ status: "not_found" });
      expect(await expectRpcError(claimant.client.rpc("redeem_ledger_guest_claim", { p_token: dead }))).toBe(
        "invalid_token",
      );
    }
    expect(await resolveLedgerClaim(third.token)).toMatchObject({ status: "ready", currentEpoch: 1, versionNo: 1 });
    expect((await ledgerTokenRow(issue.guestId))[0]?.generation).toBe(3);
  });

  it("keeps the claimed bill's nets consistent when an edit makes the claimer a user participant", async () => {
    const [ana, carla] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const owner = await createE2eeActor(ana);
    const claimant = await createE2eeActor(carla);
    const { expense, issue } = await guestOnBill(owner, groupId, [ana.id]);
    await claimant.claimGuest(await (await prepareActorClaim(owner, issue)).send());

    const edit = await owner.editExpense({
      ...expense,
      expectedVersionNo: 1,
      payload: equalSplitPayload([ana.id, carla.id], 1600),
    });
    expect(edit.versionNo).toBe(2);
    const projection = await expectActorsAgree([owner, claimant], groupId);
    expect(projection.balances).toHaveLength(2);
    expect(projection.balances).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: ana.id, netCents: 800 },
        { kind: "user", participantId: carla.id, netCents: -800 },
      ]),
    );
  });
});

const claimPreview = { displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 };

async function resolveLedgerClaim(token: string) {
  return actorRpcValue(
    await anonymousVisitor().rpc("resolve_ledger_guest_claim", { p_token: token, p_preview_version: 2 }),
    decodeLedgerClaimCapability,
  );
}

async function ledgerTokenRow(guestId: string) {
  const { rows } = await withPg((pg) =>
    pg.query<{ token_digest: Buffer; generation: number; expires_at: Date }>(
      "SELECT token_digest, generation, expires_at FROM guest_credentials.ledger_claim_tokens WHERE guest_id = $1",
      [guestId],
    ),
  );
  return rows;
}

async function guestOnBill(owner: E2eeActor, groupId: string, userIds: readonly string[]) {
  const guestId = crypto.randomUUID();
  const expense = lunchExpenseWithGuest({ groupId, payerId: owner.userId, guestId });
  const totalCents = 800 * (userIds.length + 1);
  const users = equalSplitPayload([...userIds], totalCents - 800);
  expense.header.totalCents = totalCents;
  expense.payload = {
    ...users,
    participants: [...users.participants, { kind: "guest", guestId, displayName: "Convidada" }],
    shares: [...users.shares, 800],
    payers: [{ participantIndex: 0, amountCents: totalCents }],
  };
  await owner.createExpense(expense);
  return { guestId, expense, issue: { groupId, guestId, versionNo: 1, epoch: 1, preview: claimPreview } };
}

describe.skipIf(!isIntegrationTestReady)("encrypted ledger guest links", () => {
  it("issues a week-long capability from any accepted member for the guest id the signed bill carries", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [owner, member] = await Promise.all([ana, bruno].map(createE2eeActor));
    const { guestId, issue } = await guestOnBill(owner, groupId, [ana.id]);
    expect((await expectActorsAgree([owner, member], groupId)).balances).toEqual([
      { kind: "user", participantId: ana.id, netCents: 800 },
      { kind: "guest", participantId: guestId, netCents: -800 },
    ]);

    const issued = await (await prepareActorClaim(member, issue)).send();
    expect(issued.token).toMatch(/^gst1_[A-Za-z0-9_-]{43}$/);
    const ttl = Date.parse(issued.expiresAt) - Date.now();
    expect(ttl).toBeGreaterThan(6 * 24 * 60 * 60 * 1000);
    expect(ttl).toBeLessThanOrEqual(7 * 24 * 60 * 60 * 1000);
    expect((await member.client.rpc("revoke_ledger_guest_claim", { p_guest_id: guestId })).error).toBeNull();
    const reissued = await (await prepareActorClaim(member, issue)).send();
    expect(await resolveLedgerClaim(reissued.token)).toMatchObject({ status: "ready", guestId });
    expect((await ledgerTokenRow(guestId)).map(({ generation }) => generation)).toEqual([2]);
  });

  it("treats an empty or blank token as unknown", async () => {
    const [ana] = await createTestUsers(1);
    const claimant = await createE2eeActor(ana);
    for (const token of ["", "   "]) {
      expect(await resolveLedgerClaim(token)).toEqual({ status: "not_found" });
      expect(await expectRpcError(claimant.client.rpc("redeem_ledger_guest_claim", { p_token: token }))).toBe(
        "invalid_token",
      );
    }
  });

  it("keeps the signed bytes and version while the claim lands, and the claimer bootstraps into the group", async () => {
    const [ana, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const [owner, claimant] = await Promise.all([ana, bob].map(createE2eeActor));
    const { guestId, expense, issue } = await guestOnBill(owner, groupId, [ana.id]);
    const stored = () =>
      withPg(
        async (pg) =>
          (
            await pg.query(
              `SELECT v.money_ct, v.content_ct, v.signature, v.version_hash, v.participant_user_ids, v.guest_ids, e.current_version_no
       FROM public.ledger_expense_versions v JOIN public.ledger_expenses e ON e.id = v.expense_id WHERE v.expense_id = $1`,
              [expense.expenseId],
            )
          ).rows,
      );
    const before = await stored();

    const ack = await claimant.claimGuest(await (await prepareActorClaim(owner, issue)).send());
    expect(await stored()).toEqual(before);
    const {
      rows: [claim],
    } = await withPg((pg) =>
      pg.query<{ claimed_by: string; claimed_seq: string }>(
        "SELECT claimed_by, claimed_seq::text FROM public.ledger_guests WHERE id = $1",
        [guestId],
      ),
    );
    expect(claim).toEqual({ claimed_by: bob.id, claimed_seq: String(ack.ledgerVersion) });
    const bootstrap = await readFixtureBootstrap(claimant.client);
    expect(bootstrap.groups.map(({ group }) => group.id)).toContain(groupId);
    expect((await owner.editExpense({ ...expense, expectedVersionNo: 1 })).versionNo).toBe(2);
  });

  it.each([false, true])(
    "leaves the signed bill and the guest's claim to the fold when an invitee declines (claimed first: %s)",
    async (claimedFirst) => {
      const [ana, bruno, carla] = await createTestUsers(3);
      const groupId = await createKeyedGroup({ owner: ana, accepted: [], invited: [bruno] });
      const [owner, claimant] = await Promise.all([ana, carla].map(createE2eeActor));
      const { guestId, expense, issue } = await guestOnBill(owner, groupId, [ana.id, bruno.id]);
      const before = await owner.history(expense.expenseId);
      const early = await (await prepareActorClaim(owner, issue)).send();
      if (claimedFirst) await claimant.claimGuest(early);
      expect((await authenticateAs(bruno).rpc("decline_invitation", { p_group_id: groupId })).error).toBeNull();
      if (!claimedFirst) {
        expect(await expectRpcError(claimant.client.rpc("redeem_ledger_guest_claim", { p_token: early.token }))).toBe(
          "invalid_token",
        );
        await owner.rotate(groupId);
        await claimant.claimGuest(await (await prepareActorClaim(owner, { ...issue, epoch: 2 })).send());
      }

      expect(await owner.history(expense.expenseId)).toEqual(before);
      const projection = await expectActorsAgree([owner, claimant], groupId);
      expect(projection.balances).toEqual(
        expect.arrayContaining([
          { kind: "user", participantId: ana.id, netCents: 1_600 },
          { kind: "user", participantId: bruno.id, netCents: -800 },
          { kind: "user", participantId: carla.id, netCents: -800 },
        ]),
      );
      expect((await claimant.sync(groupId)).guestClaims.get(guestId)).toBe(carla.id);
    },
  );

  it("refuses an excluded claimant without touching the capability, then admits another account", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [owner, excluded, claimant] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
    expect((await owner.client.rpc("remove_member", { p_group_id: groupId, p_user_id: bruno.id })).error).toBeNull();
    const epoch = await owner.rotate(groupId);
    const { guestId, expense, issue } = await guestOnBill(owner, groupId, [ana.id]);
    const { token } = await (await prepareActorClaim(owner, { ...issue, epoch })).send();
    const credential = await ledgerTokenRow(guestId);
    const before = await owner.history(expense.expenseId);

    expect(await expectRpcError(excluded.client.rpc("redeem_ledger_guest_claim", { p_token: token }))).toBe(
      "member_excluded",
    );
    expect(await ledgerTokenRow(guestId)).toEqual(credential);
    expect(await owner.history(expense.expenseId)).toEqual(before);
    const { rows } = await withPg((pg) =>
      pg.query(
        `SELECT (SELECT claimed_by FROM public.ledger_guests WHERE id = $1) AS claimed_by,
        EXISTS (SELECT 1 FROM public.group_members WHERE group_id = $2 AND user_id = $3) AS member`,
        [guestId, groupId, bruno.id],
      ),
    );
    expect(rows).toEqual([{ claimed_by: null, member: false }]);
    const ack = actorRpcValue(
      await claimant.client.rpc("redeem_ledger_guest_claim", { p_token: token }),
      decodeMutationAck,
    );
    expect(ack.groupId).toBe(groupId);
  });

  it("lets the other DM partner claim a DM guest and refuses an outsider", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const [owner, partner] = await Promise.all([ana, bruno].map(createE2eeActor));
    const { groupId } = actorRpcValue(
      await owner.client.rpc("get_or_create_dm", await dmArgs(ana, bruno.id)),
      decodeMutationAck,
    );
    const { guestId, issue } = await guestOnBill(owner, groupId, [ana.id]);
    const credential = await (await prepareActorClaim(owner, issue)).send();
    expect(
      await expectRpcError(authenticateAs(carla).rpc("redeem_ledger_guest_claim", { p_token: credential.token })),
    ).toBe("invalid_operation");
    await partner.claimGuest(credential);
    expect((await partner.sync(groupId)).guestClaims.get(guestId)).toBe(bruno.id);
  });

  it("keeps each ledger guest's claim tuple whole", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const { guestId } = await guestOnBill(await createE2eeActor(ana), groupId, [ana.id]);
    const update = (set: string, params: unknown[]) =>
      withPg((pg) => pg.query(`UPDATE public.ledger_guests SET ${set} WHERE id = $1`, [guestId, ...params]));
    await expect(update("claimed_by = $2, claimed_at = NULL, claimed_seq = NULL", [ana.id])).rejects.toThrow(
      /ledger_guests_claim_(seq_)?state/,
    );
    await expect(update("claimed_by = $2, claimed_at = now(), claimed_seq = NULL", [ana.id])).rejects.toThrow(
      /ledger_guests_claim_seq_state/,
    );
    await expect(update("claimed_by = NULL, claimed_at = NULL, claimed_seq = 1", [])).rejects.toThrow(
      /ledger_guests_claim_(seq_)?state/,
    );
    await update("claimed_by = $2, claimed_at = now(), claimed_seq = 1000000", [ana.id]);
    await update("claimed_by = NULL, claimed_at = NULL, claimed_seq = NULL", []);
  });

  it("drops an unclaimed guest from the balances when an edit removes its slot", async () => {
    const [ana, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bob] });
    const owner = await createE2eeActor(ana);
    const { expense } = await guestOnBill(owner, groupId, [ana.id, bob.id]);
    const before = await expectActorsAgree([owner], groupId);
    expect(before.balances.filter((row) => row.kind === "guest")).toHaveLength(1);
    await owner.editExpense({ ...expense, expectedVersionNo: 1, payload: equalSplitPayload([ana.id, bob.id], 2400) });
    const after = await expectActorsAgree([owner], groupId);
    expect(after.balances.filter((row) => row.kind === "guest")).toEqual([]);
  });

  it("keeps v1 and v2 guest-shaped after a claim, shows the claimer as a user from v3, and revokes a removed participant", async () => {
    const [ana, bob] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bob] });
    const [owner, claimant] = await Promise.all([ana, bob].map(createE2eeActor));
    const { guestId, expense, issue } = await guestOnBill(owner, groupId, [ana.id]);
    expect((await owner.editExpense({ ...expense, expectedVersionNo: 1 })).versionNo).toBe(2);

    await claimant.claimGuest(await (await prepareActorClaim(owner, { ...issue, versionNo: 2 })).send());
    const guestShape = { kind: "guest", guestId };
    const history = await owner.history(expense.expenseId);
    expect(history.versions.map((version) => version.money?.participants[1])).toEqual([
      expect.objectContaining(guestShape),
      expect.objectContaining(guestShape),
    ]);
    expect((await owner.sync(groupId)).expenses.get(expense.expenseId)?.current).toMatchObject({
      lifecycle: "active",
      versionNo: 2,
    });

    const bobPayload: typeof expense.payload = {
      ...expense.payload,
      participants: [
        { kind: "user", userId: ana.id },
        { kind: "user", userId: bob.id },
      ],
    };
    expect((await owner.editExpense({ ...expense, expectedVersionNo: 2, payload: bobPayload })).versionNo).toBe(3);
    expect((await owner.history(expense.expenseId)).versions[2]?.money?.participants[1]).toEqual({
      kind: "user",
      userId: bob.id,
    });
    expect((await claimant.editExpense({ ...expense, expectedVersionNo: 3, payload: bobPayload })).versionNo).toBe(4);
    expect((await owner.history(expense.expenseId)).versions[3]?.money?.participants[1]).toEqual({
      kind: "user",
      userId: bob.id,
    });

    const removedPayload: typeof expense.payload = {
      ...expense.payload,
      participants: [{ kind: "user", userId: ana.id }],
      shares: [1600],
      payers: [{ participantIndex: 0, amountCents: 1600 }],
    };
    expect((await owner.editExpense({ ...expense, expectedVersionNo: 4, payload: removedPayload })).versionNo).toBe(5);
    await expect(claimant.editExpense({ ...expense, expectedVersionNo: 5, payload: bobPayload })).rejects.toMatchObject(
      { code: "not_expense_party" },
    );
    await expect(claimant.deleteExpense(expense)).rejects.toMatchObject({ code: "not_expense_party" });
  });

  it("refuses a guest claim by the bill's own participant with already_participant", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [] });
    const owner = await createE2eeActor(ana);
    const { issue } = await guestOnBill(owner, groupId, [ana.id]);
    const credential = await (await prepareActorClaim(owner, issue)).send();
    expect(await expectRpcError(owner.client.rpc("redeem_ledger_guest_claim", { p_token: credential.token }))).toBe(
      "already_participant",
    );
  });
});
