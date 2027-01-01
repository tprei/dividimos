import { beforeAll, describe, expect, it } from "vitest";
import { raceOnGroupLock, whileHoldingGroupLock } from "@/test/db-race-barrier";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { changedAtSeqOf, prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, lunchExpenseWithGuest } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const PREVIEW = { displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 };

/** A Postgres-level failure reaching the client is a bug, never an outcome. */
const LEAKED_INTERNALS = /40001|40P01|deadlock|could not serialize|current transaction is aborted/i;

interface Settled {
  ok: boolean;
  value: unknown;
  message: string;
}

function summarize(results: PromiseSettledResult<{ data: unknown; error: { message: string } | null }>[]): Settled[] {
  return results.map((result) => {
    if (result.status === "rejected") {
      return { ok: false, value: null, message: String(result.reason) };
    }
    return {
      ok: result.value.error === null,
      value: result.value.data,
      message: result.value.error?.message ?? "",
    };
  });
}

function expectNoLeakedInternals(outcomes: readonly Settled[]): void {
  for (const outcome of outcomes) {
    expect(outcome.message).not.toMatch(LEAKED_INTERNALS);
  }
}

describe.skipIf(!isIntegrationTestReady)("ledger RPCs under forced lock contention", () => {
  let databaseUrl = "";

  beforeAll(() => {
    databaseUrl = process.env.SUPABASE_DB_URL ?? "";
    if (!databaseUrl) throw new Error("SUPABASE_DB_URL is required for contention tests");
  });

  async function guestWithClaimant({ rivalIsMember }: { rivalIsMember: boolean }) {
    const [ownerUser, claimantUser, rivalUser] = await createTestUsers(3);
    const groupId = await createKeyedGroup({
      owner: ownerUser,
      accepted: rivalIsMember ? [rivalUser] : [],
    });
    const owner = await createE2eeActor(ownerUser);
    const claimant = await createE2eeActor(claimantUser);
    const rival = await createE2eeActor(rivalUser);
    const guestId = crypto.randomUUID();
    await owner.createExpense(lunchExpenseWithGuest({ groupId, guestId, payerId: ownerUser.id }));
    const prepared = await prepareActorClaim(owner, { groupId, guestId, versionNo: 1, epoch: 1, preview: PREVIEW });
    const credential = await prepared.send();
    return { owner, groupId, guestId, token: credential.token, claimant, rival };
  }

  async function claimState(groupId: string, guestId: string, userId: string) {
    return withPg(async (client) => {
      const guest = await client.query<{ claimed_by: string | null }>(
        "select claimed_by from public.ledger_guests where id = $1",
        [guestId],
      );
      const members = await client.query<{ count: string }>(
        "select count(*) as count from public.group_members where group_id = $1 and user_id = $2",
        [groupId, userId],
      );
      return { claimedBy: guest.rows[0]?.claimed_by ?? null, memberRows: Number(members.rows[0].count) };
    });
  }

  it("lets exactly one of two concurrent claimants win the same token", async () => {
    const { groupId, guestId, token, claimant, rival } = await guestWithClaimant({ rivalIsMember: false });
    const args = { p_token: token, p_shown_at_seq: await changedAtSeqOf(claimant.client, token) };

    const { result, contention } = await raceOnGroupLock(
      databaseUrl,
      { groupId, queryContains: ["redeem_ledger_guest_claim"] },
      () =>
        Promise.allSettled([
          claimant.client.rpc("redeem_ledger_guest_claim", args),
          rival.client.rpc("redeem_ledger_guest_claim", args),
        ]),
    );

    expect(contention.observed).toBe(true);
    const outcomes = summarize(result);
    expectNoLeakedInternals(outcomes);
    expect(outcomes.filter((outcome) => outcome.ok)).toHaveLength(1);
    expect(outcomes.find((outcome) => !outcome.ok)?.message).toBe("already_claimed");

    const winner = outcomes[0].ok ? claimant : rival;
    const loser = winner === claimant ? rival : claimant;
    expect(await claimState(groupId, guestId, winner.userId)).toEqual({
      claimedBy: winner.userId,
      memberRows: 1,
    });
    expect(await claimState(groupId, guestId, loser.userId)).toEqual({
      claimedBy: winner.userId,
      memberRows: 0,
    });
  });

  it("fails the claim with invalid_token when a non-creator member revokes during the lock wait, and balances stay unchanged", async () => {
    const { owner, claimant, rival, groupId, guestId, token } = await guestWithClaimant({ rivalIsMember: true });
    const balancesBefore = (await expectActorsAgree([owner], groupId)).balances;
    const args = { p_token: token, p_shown_at_seq: await changedAtSeqOf(claimant.client, token) };

    const claim = await whileHoldingGroupLock(
      databaseUrl,
      {
        groupId,
        queryContains: "redeem_ledger_guest_claim",
        send: () => claimant.client.rpc("redeem_ledger_guest_claim", args),
      },
      async (holder) => {
        await holder.query("select set_config('request.jwt.claim.sub', $1, true)", [rival.userId]);
        await holder.query("select public.revoke_ledger_guest_claim($1)", [guestId]);
      },
    );
    expect(claim.error?.message).toBe("invalid_token");

    expect(await claimState(groupId, guestId, claimant.userId)).toEqual({ claimedBy: null, memberRows: 0 });
    expect((await expectActorsAgree([owner], groupId)).balances).toEqual(balancesBefore);
  });
});
