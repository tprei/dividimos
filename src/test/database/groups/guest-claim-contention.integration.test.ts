import { describe, expect, it } from "vitest";
import { userNetCents } from "@/ledger/domain/group-balances";
import { dispatchInOrder, forceLockContentionRace } from "@/test/db-race-barrier";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, splitExpense } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const preview = { displayName: "Convidada", expenseTitle: "Almoço", shareCents: 400 };

describe.skipIf(!isIntegrationTestReady)("guest claim contention", () => {
  it("lets exactly one of two claimants redeem a guest token while both resolve behind the group lock", async () => {
    const databaseUrl = process.env.SUPABASE_DB_URL;
    if (!databaseUrl) throw new Error("SUPABASE_DB_URL is required for contention tests");
    const [ana, bruno, claimantA, claimantB] = await createTestUsers(4);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const owner = await createE2eeActor(ana);
    const guestId = crypto.randomUUID();
    const bill = splitExpense(groupId, [ana.id, bruno.id, { guestId, displayName: "Convidada" }], [400, 400, 400]);
    await owner.createExpense(bill);
    const credential = await (
      await prepareActorClaim(owner, { groupId, guestId, versionNo: 1, epoch: 1, preview })
    ).send();
    const actorA = await createE2eeActor(claimantA);
    const actorB = await createE2eeActor(claimantB);

    const { result, contention } = await forceLockContentionRace(
      databaseUrl,
      {
        lockSql: "select id from groups where id = $1 for update",
        lockParams: [groupId],
        queryContains: ["resolve_ledger_guest_claim"],
        expectedRacers: 2,
      },
      () =>
        dispatchInOrder({
          databaseUrl,
          queryContains: "resolve_ledger_guest_claim",
          first: () => actorA.claimGuest(credential),
          second: () => actorB.claimGuest(credential),
        }),
    );

    expect(contention.observed).toBe(true);
    expect(result.map((outcome) => outcome.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(result.find((outcome) => outcome.status === "rejected")).toMatchObject({
      status: "rejected",
      reason: { code: "already_claimed" },
    });

    const guestRows = await withPg((pg) =>
      pg.query<{ claimed_by: string | null }>("SELECT claimed_by FROM public.ledger_guests WHERE id = $1", [guestId]),
    );
    const claimedBy = guestRows.rows.map((row) => row.claimed_by);
    expect(claimedBy).toHaveLength(1);
    expect([claimantA.id, claimantB.id]).toContain(claimedBy[0]);
    const winnerIsB = claimedBy[0] === claimantB.id;
    const winnerUser = winnerIsB ? claimantB : claimantA;
    const winnerActor = winnerIsB ? actorB : actorA;
    const loserUser = winnerIsB ? claimantA : claimantB;

    const { balances } = await expectActorsAgree([owner, winnerActor], groupId);
    expect(userNetCents(balances, ana.id)).toBe(800);
    expect(userNetCents(balances, bruno.id)).toBe(-400);
    expect(userNetCents(balances, winnerUser.id)).toBe(-400);
    expect(balances.some((row) => row.kind === "guest")).toBe(false);
    expect(balances.reduce((sum, row) => sum + row.netCents, 0)).toBe(0);

    const loserMemberships = await withPg((pg) =>
      pg.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM public.group_members WHERE group_id = $1 AND user_id = $2",
        [groupId, loserUser.id],
      ),
    );
    expect(loserMemberships.rows).toEqual([{ count: 0 }]);
  });
});
