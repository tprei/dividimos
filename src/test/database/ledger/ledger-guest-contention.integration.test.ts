import { beforeAll, describe, expect, it } from "vitest";
import { raceOnGroupLock, whileHoldingGroupLock } from "@/test/db-race-barrier";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { changedAtSeqOf, prepareActorClaim, resolveActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpense, lunchExpenseWithGuest } from "@/test/e2ee-actor-fixtures";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createE2eeActor, createTestUsers, memberStatuses, queryRows, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const PREVIEW = { displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 };
const LEAKED_INTERNALS = /40001|40P01|deadlock|could not serialize|current transaction is aborted/i;

describe.skipIf(!isIntegrationTestReady)("encrypted guest claims under forced lock contention", () => {
  let databaseUrl = "";

  beforeAll(() => {
    databaseUrl = process.env.SUPABASE_DB_URL ?? "";
    if (!databaseUrl) throw new Error("SUPABASE_DB_URL is required for contention tests");
  });

  type Fixture = {
    owner: E2eeActor;
    claimant: E2eeActor;
    groupId: string;
    guestId: string;
    expenseId: string;
    credential: { token: string; expiresAt: string; linkKey: string };
  };

  async function guestWithClaimant(extraClaimants = 0): Promise<Fixture & { rivals: E2eeActor[] }> {
    const users = await createTestUsers(2 + extraClaimants);
    const [ownerUser] = users;
    const groupId = await createKeyedGroup({ owner: ownerUser, accepted: [] });
    const [owner, claimant, ...rivals] = await Promise.all(users.map(createE2eeActor));
    const guestId = crypto.randomUUID();
    const expense = lunchExpenseWithGuest({ groupId, guestId, payerId: ownerUser.id });
    await owner.createExpense(expense);
    const credential = await (
      await prepareActorClaim(owner, {
        groupId,
        guestId,
        versionNo: 1,
        epoch: 1,
        preview: PREVIEW,
      })
    ).send();
    return { owner, claimant, rivals, groupId, guestId, expenseId: expense.expenseId, credential };
  }

  async function dispatchRedeem(
    actor: E2eeActor,
    token: string,
    p_shown_at_seq: number,
  ): Promise<{ ok: boolean; message: string }> {
    try {
      const value = await actor.client.rpc("redeem_ledger_guest_claim", { p_token: token, p_shown_at_seq });
      return { ok: value.error === null, message: value.error?.message ?? "" };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  async function claimState(
    groupId: string,
    guestId: string,
    userId: string,
  ): Promise<{ claimedBy: string | null; member: boolean }> {
    const [[guest], members] = await Promise.all([
      queryRows<{ claimed_by: string | null }>("select claimed_by from public.ledger_guests where id = $1", [guestId]),
      memberStatuses(groupId),
    ]);
    return { claimedBy: guest?.claimed_by ?? null, member: members.has(userId) };
  }

  it("resolves a claim racing an edit that drops the guest", async () => {
    const { owner, claimant, groupId, guestId, expenseId, credential } = await guestWithClaimant();
    const withoutGuest = { ...lunchExpense(groupId, [owner.userId]), expenseId, expectedVersionNo: 1 };
    const edit = await owner.prepareEdit(withoutGuest);

    const { result, contention } = await raceOnGroupLock(
      databaseUrl,
      { groupId, queryContains: ["resolve_ledger_guest_claim", "append_expense_version"] },
      () => Promise.allSettled([claimant.claimGuest(credential), edit.send()]),
    );

    expect(contention.observed).toBe(true);
    const [claim, editOutcome] = result;
    expect(editOutcome.status).toBe("fulfilled");
    const outcomeMessages = result.map((outcome) =>
      outcome.status === "rejected"
        ? String(outcome.reason instanceof Error ? outcome.reason.message : outcome.reason)
        : "",
    );
    expect(outcomeMessages.some((message) => LEAKED_INTERNALS.test(message))).toBe(false);

    if (claim.status === "fulfilled") {
      const projection = await expectActorsAgree([owner, claimant], groupId);
      expect(projection.balances).toEqual([]);
      expect(await claimState(groupId, guestId, claimant.userId)).toEqual({ claimedBy: claimant.userId, member: true });
    } else {
      expect(claim.reason).toMatchObject({ code: "invalid_token" });
      expect(await claimState(groupId, guestId, claimant.userId)).toEqual({ claimedBy: null, member: false });
      await expectActorsAgree([owner], groupId);
    }
  });

  it("lets exactly one of two concurrent claimants win the same token", async () => {
    const { owner, claimant, rivals, groupId, guestId, credential } = await guestWithClaimant(1);
    const rival = rivals[0];

    const { result, contention } = await raceOnGroupLock(
      databaseUrl,
      { groupId, queryContains: ["resolve_ledger_guest_claim"] },
      () => Promise.allSettled([claimant.claimGuest(credential), rival.claimGuest(credential)]),
    );

    expect(contention.observed).toBe(true);
    const winners = result.filter((outcome) => outcome.status === "fulfilled");
    const losers = result.filter((outcome) => outcome.status === "rejected");
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(losers[0].reason).toMatchObject({ code: expect.stringMatching(/^(already_claimed|invalid_token)$/) });

    const winner = result[0].status === "fulfilled" ? claimant : rival;
    const loser = winner === claimant ? rival : claimant;
    expect(await claimState(groupId, guestId, winner.userId)).toEqual({ claimedBy: winner.userId, member: true });
    expect(await claimState(groupId, guestId, loser.userId)).toEqual({ claimedBy: winner.userId, member: false });
    await expectActorsAgree([owner, winner], groupId);
  });

  it("fails the claim with invalid_token when a revoke commits while the claim waits on the group lock", async () => {
    const { owner, claimant, groupId, guestId, credential } = await guestWithClaimant();
    const shown = await changedAtSeqOf(claimant.client, credential.token);

    const claim = await whileHoldingGroupLock(
      databaseUrl,
      {
        groupId,
        queryContains: "redeem_ledger_guest_claim",
        send: () => dispatchRedeem(claimant, credential.token, shown),
      },
      async (holder) => {
        await holder.query("select set_config('request.jwt.claim.sub', $1, true)", [owner.userId]);
        await holder.query("select public.revoke_ledger_guest_claim($1)", [guestId]);
      },
    );
    expect(claim).toEqual({ ok: false, message: "invalid_token" });

    expect(await claimState(groupId, guestId, claimant.userId)).toEqual({ claimedBy: null, member: false });
    expect(await resolveActorClaim(claimant.client, credential.token)).toEqual({ status: "not_found" });
    await expectActorsAgree([owner], groupId);
  });

  it("fails the old token with invalid_token when a rotation commits while the claim waits, then the new token claims", async () => {
    const { owner, claimant, groupId, guestId, credential } = await guestWithClaimant();
    const shown = await changedAtSeqOf(claimant.client, credential.token);
    const { proof, wraps } = await owner.prepareKeyring({
      groupId,
      epoch: 2,
      recipients: [owner.publicKey()],
    });

    const claim = await whileHoldingGroupLock(
      databaseUrl,
      {
        groupId,
        queryContains: "redeem_ledger_guest_claim",
        send: () => dispatchRedeem(claimant, credential.token, shown),
      },
      async (holder) => {
        await holder.query("select set_config('request.jwt.claim.sub', $1, true)", [owner.userId]);
        await holder.query("update public.groups set rotation_required_at = now() where id = $1", [groupId]);
        await holder.query("select public.rotate_group_epoch($1, $2, $3::jsonb, $4, $5, $6)", [
          groupId,
          1,
          JSON.stringify(wraps),
          proof.commitment,
          proof.signature,
          proof.creatorGeneration,
        ]);
      },
    );
    expect(claim).toEqual({ ok: false, message: "invalid_token" });

    expect(await claimState(groupId, guestId, claimant.userId)).toEqual({ claimedBy: null, member: false });
    await owner.loadGroupKeys();
    const fresh = await (
      await prepareActorClaim(owner, {
        groupId,
        guestId,
        versionNo: 1,
        epoch: 2,
        preview: PREVIEW,
      })
    ).send();
    const ack = await claimant.claimGuest(fresh);
    expect(ack.groupId).toBe(groupId);
    await expectActorsAgree([owner, claimant], groupId);
  });

  it("fails the claim with invalid_token when the token expires while the claim waits on the group lock", async () => {
    const { owner, claimant, groupId, guestId, credential } = await guestWithClaimant();
    const shown = await changedAtSeqOf(claimant.client, credential.token);
    await withPg((client) =>
      client.query(
        "update guest_credentials.ledger_claim_tokens " +
          "set expires_at = clock_timestamp() + interval '500 milliseconds' where guest_id = $1",
        [guestId],
      ),
    );

    const claim = await whileHoldingGroupLock(
      databaseUrl,
      {
        groupId,
        queryContains: "redeem_ledger_guest_claim",
        send: () => dispatchRedeem(claimant, credential.token, shown),
      },
      async (holder) => {
        const expired = await holder
          .query<{ expired: boolean }>(
            "select clock_timestamp() > expires_at as expired " +
              "from guest_credentials.ledger_claim_tokens where guest_id = $1",
            [guestId],
          )
          .then(async (first) => {
            if (first.rows[0]?.expired) return true;
            // Expiry lives in PostgreSQL's clock while the redeem queues on its
            // lock, so fake timers cannot drive it; wait on the real clock.
            const { promise, resolve } = Promise.withResolvers<void>();
            setTimeout(resolve, 700);
            await promise;
            const second = await holder.query<{ expired: boolean }>(
              "select clock_timestamp() > expires_at as expired " +
                "from guest_credentials.ledger_claim_tokens where guest_id = $1",
              [guestId],
            );
            return second.rows[0]?.expired === true;
          });
        expect(expired).toBe(true);
      },
    );
    expect(claim).toEqual({ ok: false, message: "invalid_token" });

    expect(await claimState(groupId, guestId, claimant.userId)).toEqual({ claimedBy: null, member: false });
    await expectActorsAgree([owner], groupId);
  });

  it("fails the claim with invalid_token when an edit removes the guest while the claim waits on the group lock", async () => {
    const { owner, claimant, groupId, guestId, expenseId, credential } = await guestWithClaimant();
    const shown = await changedAtSeqOf(claimant.client, credential.token);
    const withoutGuest = { ...lunchExpense(groupId, [owner.userId]), expenseId, expectedVersionNo: 1 };
    const { args } = await owner.prepareEdit(withoutGuest);

    const claim = await whileHoldingGroupLock(
      databaseUrl,
      {
        groupId,
        queryContains: "redeem_ledger_guest_claim",
        send: () => dispatchRedeem(claimant, credential.token, shown),
      },
      async (holder) => {
        await holder.query("select set_config('request.jwt.claim.sub', $1, true)", [owner.userId]);
        await holder.query(
          "select public.append_expense_version($1,$2,$3,$4,$5,$6,$7,$8::uuid[],$9::bytea,$10::bytea,$11::bytea," +
            "$12::bytea,$13::bytea,$14::uuid[],$15::uuid,$16::integer,$17::bytea)",
          [
            args.p_group_id,
            args.p_expense_id,
            args.p_version_no,
            args.p_epoch,
            args.p_author_generation,
            args.p_schema_version,
            args.p_lifecycle,
            args.p_participant_user_ids,
            args.p_money_ct,
            args.p_content_ct,
            args.p_prev_hash,
            args.p_signature,
            args.p_version_hash,
            args.p_guest_ids,
            args.p_client_id ?? null,
            args.p_expected_version_no ?? null,
            args.p_receipt_digest ?? null,
          ],
        );
      },
    );
    expect(claim).toEqual({ ok: false, message: "invalid_token" });

    expect(await claimState(groupId, guestId, claimant.userId)).toEqual({ claimedBy: null, member: false });
    const projection = await expectActorsAgree([owner], groupId);
    expect(projection.expenses[0]).toMatchObject({ expenseId, versionNo: 2, lifecycle: "active" });
  });

  it("keeps the membership when adoption fails after redemption and resumes once the keyring is intact", async () => {
    const { owner, claimant, groupId, guestId, credential } = await guestWithClaimant();
    const [{ sealed_keyring: intactKeyring }] = await queryRows<{ sealed_keyring: Buffer }>(
      "select sealed_keyring from guest_credentials.ledger_claim_tokens where guest_id = $1",
      [guestId],
    );
    await withPg((client) =>
      client.query(
        "update guest_credentials.ledger_claim_tokens set sealed_keyring = '\\xdeadbeef' where guest_id = $1",
        [guestId],
      ),
    );

    await expect(claimant.claimGuest(credential)).rejects.toThrow();
    expect(await claimState(groupId, guestId, claimant.userId)).toEqual({ claimedBy: claimant.userId, member: true });
    await expect(claimant.sync(groupId)).rejects.toMatchObject({ code: "group_locked" });

    await withPg((client) =>
      client.query("update guest_credentials.ledger_claim_tokens set sealed_keyring = $2 where guest_id = $1", [
        guestId,
        intactKeyring,
      ]),
    );
    await claimant.claimGuest(credential);
    const events = await queryRows<{ count: number }>(
      "select count(*)::int as count from public.group_events where group_id = $1 and kind = 'guest_claimed'",
      [groupId],
    );
    expect(events).toEqual([{ count: 1 }]);
    await expectActorsAgree([owner, claimant], groupId);
  });
});
