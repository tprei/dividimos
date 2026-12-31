import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { decodeLedgerClaimCapability } from "@/groups/infrastructure/invite-wire";
import { forceLockContentionRace } from "@/test/db-race-barrier";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpenseWithGuest } from "@/test/e2ee-actor-fixtures";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createE2eeActor, createTestUsers, equalSplitPayload, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const LOCK_GROUP_SQL = "select id from public.groups where id = $1 for update";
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

  async function resolveReady(actor: E2eeActor, token: string): Promise<void> {
    const capability = actorRpcValue(
      await actor.client.rpc("resolve_ledger_guest_claim", { p_token: token, p_preview_version: 3 }),
      decodeLedgerClaimCapability,
    );
    expect(capability.status).toBe("ready");
  }

  async function dispatchRedeem(actor: E2eeActor, token: string): Promise<{ ok: boolean; message: string }> {
    try {
      const value = await actor.client.rpc("redeem_ledger_guest_claim", { p_token: token });
      return { ok: value.error === null, message: value.error?.message ?? "" };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  /** Proves a backend is genuinely queued on a lock (not just slow). */
  async function waitForLockWait(monitor: Client, queryPattern: string, timeoutMs = 5000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const { rows } = await monitor.query<{ wait_event_type: string | null }>(
        "select wait_event_type from pg_stat_activity " +
          "where pid <> pg_backend_pid() and state = 'active' and query ilike $1",
        [`%${queryPattern}%`],
      );
      if (rows.some((row) => row.wait_event_type === "Lock")) return true;
      const { promise, resolve } = Promise.withResolvers<void>();
      setTimeout(resolve, 5);
      await promise;
    }
    return false;
  }

  async function claimState(
    groupId: string,
    guestId: string,
    userId: string,
  ): Promise<{ claimedBy: string | null; member: boolean }> {
    return withPg(async (client) => {
      const guest = await client.query<{ claimed_by: string | null }>(
        "select claimed_by from public.ledger_guests where id = $1",
        [guestId],
      );
      const member = await client.query<{ count: string }>(
        "select count(*) as count from public.group_members where group_id = $1 and user_id = $2",
        [groupId, userId],
      );
      return { claimedBy: guest.rows[0]?.claimed_by ?? null, member: Number(member.rows[0].count) > 0 };
    });
  }

  it("resolves a claim racing an edit that drops the guest", async () => {
    const { owner, claimant, groupId, guestId, expenseId, credential } = await guestWithClaimant();
    const edit = await owner.prepareEdit({
      groupId,
      expenseId,
      expectedVersionNo: 1,
      header: {
        title: "Almoço",
        occurredOn: "2026-11-26",
        expenseType: "single_amount",
        merchantName: null,
        totalCents: 1600,
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      payload: equalSplitPayload([owner.userId], 1600),
    });

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: LOCK_GROUP_SQL,
        lockParams: [groupId],
        queryContains: ["resolve_ledger_guest_claim", "append_expense_version"],
        expectedRacers: 2,
      },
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

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: LOCK_GROUP_SQL,
        lockParams: [groupId],
        queryContains: ["resolve_ledger_guest_claim"],
        expectedRacers: 2,
      },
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
    await resolveReady(claimant, credential.token);

    const holder = new Client(databaseUrl);
    const monitor = new Client(databaseUrl);
    await holder.connect();
    await monitor.connect();
    try {
      await holder.query("begin");
      await holder.query(LOCK_GROUP_SQL, [groupId]);
      const claimPromise = dispatchRedeem(claimant, credential.token);
      expect(await waitForLockWait(monitor, "redeem_ledger_guest_claim")).toBe(true);

      await holder.query("select set_config('request.jwt.claim.sub', $1, true)", [owner.userId]);
      await holder.query("select public.revoke_ledger_guest_claim($1)", [guestId]);
      await holder.query("commit");

      expect(await claimPromise).toEqual({ ok: false, message: "invalid_token" });
    } finally {
      await holder.query("rollback").catch(() => {});
      await holder.end();
      await monitor.end();
    }

    expect(await claimState(groupId, guestId, claimant.userId)).toEqual({ claimedBy: null, member: false });
    const capability = actorRpcValue(
      await claimant.client.rpc("resolve_ledger_guest_claim", { p_token: credential.token, p_preview_version: 3 }),
      decodeLedgerClaimCapability,
    );
    expect(capability).toEqual({ status: "not_found" });
    await expectActorsAgree([owner], groupId);
  });

  it("fails the old token with invalid_token when a rotation commits while the claim waits, then the new token claims", async () => {
    const { owner, claimant, groupId, guestId, credential } = await guestWithClaimant();
    await resolveReady(claimant, credential.token);
    const { proof, wraps } = await owner.prepareKeyring({
      groupId,
      epoch: 2,
      recipients: [owner.publicKey()],
    });

    const holder = new Client(databaseUrl);
    const monitor = new Client(databaseUrl);
    await holder.connect();
    await monitor.connect();
    try {
      await holder.query("begin");
      await holder.query(LOCK_GROUP_SQL, [groupId]);
      const claimPromise = dispatchRedeem(claimant, credential.token);
      expect(await waitForLockWait(monitor, "redeem_ledger_guest_claim")).toBe(true);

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
      await holder.query("commit");

      expect(await claimPromise).toEqual({ ok: false, message: "invalid_token" });
    } finally {
      await holder.query("rollback").catch(() => {});
      await holder.end();
      await monitor.end();
    }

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
    await resolveReady(claimant, credential.token);
    await withPg((client) =>
      client.query(
        "update guest_credentials.ledger_claim_tokens " +
          "set expires_at = clock_timestamp() + interval '500 milliseconds' where guest_id = $1",
        [guestId],
      ),
    );

    const holder = new Client(databaseUrl);
    const monitor = new Client(databaseUrl);
    await holder.connect();
    await monitor.connect();
    try {
      await holder.query("begin");
      await holder.query(LOCK_GROUP_SQL, [groupId]);
      const claimPromise = dispatchRedeem(claimant, credential.token);
      expect(await waitForLockWait(monitor, "redeem_ledger_guest_claim")).toBe(true);

      const expired = await monitor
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
          const second = await monitor.query<{ expired: boolean }>(
            "select clock_timestamp() > expires_at as expired " +
              "from guest_credentials.ledger_claim_tokens where guest_id = $1",
            [guestId],
          );
          return second.rows[0]?.expired === true;
        });
      expect(expired).toBe(true);

      await holder.query("commit");
      expect(await claimPromise).toEqual({ ok: false, message: "invalid_token" });
    } finally {
      await holder.query("rollback").catch(() => {});
      await holder.end();
      await monitor.end();
    }

    expect(await claimState(groupId, guestId, claimant.userId)).toEqual({ claimedBy: null, member: false });
    await expectActorsAgree([owner], groupId);
  });

  it("fails the claim with invalid_token when an edit removes the guest while the claim waits on the group lock", async () => {
    const { owner, claimant, groupId, guestId, expenseId, credential } = await guestWithClaimant();
    await resolveReady(claimant, credential.token);
    const edit = await owner.prepareEdit({
      groupId,
      expenseId,
      expectedVersionNo: 1,
      header: {
        title: "Almoço",
        occurredOn: "2026-11-26",
        expenseType: "single_amount",
        merchantName: null,
        totalCents: 1600,
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      },
      payload: equalSplitPayload([owner.userId], 1600),
    });
    const args = edit.args;

    const holder = new Client(databaseUrl);
    const monitor = new Client(databaseUrl);
    await holder.connect();
    await monitor.connect();
    try {
      await holder.query("begin");
      await holder.query(LOCK_GROUP_SQL, [groupId]);
      const claimPromise = dispatchRedeem(claimant, credential.token);
      expect(await waitForLockWait(monitor, "redeem_ledger_guest_claim")).toBe(true);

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
      await holder.query("commit");

      expect(await claimPromise).toEqual({ ok: false, message: "invalid_token" });
    } finally {
      await holder.query("rollback").catch(() => {});
      await holder.end();
      await monitor.end();
    }

    expect(await claimState(groupId, guestId, claimant.userId)).toEqual({ claimedBy: null, member: false });
    const projection = await expectActorsAgree([owner], groupId);
    expect(projection.expenses[0]).toMatchObject({ expenseId, versionNo: 2, lifecycle: "active" });
  });

  it("keeps the membership when adoption fails after redemption and resumes once the keyring is intact", async () => {
    const { owner, claimant, groupId, guestId, credential } = await guestWithClaimant();
    const {
      rows: [{ sealed_keyring: intactKeyring }],
    } = await withPg((client) =>
      client.query<{ sealed_keyring: Buffer }>(
        "select sealed_keyring from guest_credentials.ledger_claim_tokens where guest_id = $1",
        [guestId],
      ),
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
    const events = await withPg((client) =>
      client.query<{ count: string }>(
        "select count(*) as count from public.group_events where group_id = $1 and kind = 'guest_claimed'",
        [groupId],
      ),
    );
    expect(Number(events.rows[0].count)).toBe(1);
    await expectActorsAgree([owner, claimant], groupId);
  });
});
