import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createExpense,
  createGroupWithMembers,
  createTestUsers,
  equalSplitPayload,
  expectRpcError,
  type TestUser,
} from "@/test/integration-helpers";
import type { GuestClaimPreview } from "@/lib/e2ee/claim-preview";
import { groupSpendingOf } from "@/lib/ledger/facts/fold";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, expenseFact, lunchExpense, splitExpense } from "@/test/e2ee-actor-fixtures";

interface RpcError {
  message: string;
}

async function rpc<T>(
  client: SupabaseClient,
  functionName: string,
  args: Record<string, unknown>,
): Promise<T> {
  const { data, error } = (await client.rpc(functionName as never, args as never)) as {
    data: T | null;
    error: RpcError | null;
  };
  if (error) throw new Error(`${functionName} failed: ${error.message}`);
  return data as T;
}

interface GroupOverview {
  avatar: { kind: string };
  spending: {
    totalCents: number;
    participants: Array<{
      kind: "user" | "guest";
      participantId: string;
      shareCents: number;
      user?: { id: string; name: string };
      displayName?: string;
    }>;
  } | null;
}

interface GroupOverviewResponse {
  snapshot: { group: { id: string; kind: string } };
  overview: GroupOverview;
}

describe.skipIf(!isIntegrationTestReady)("group overview reads", () => {
  let alice: TestUser;
  let bob: TestUser;
  let carol: TestUser;
  let outsider: TestUser;
  let aliceClient: SupabaseClient;
  let carolClient: SupabaseClient;
  let outsiderClient: SupabaseClient;

  beforeAll(async () => {
    [alice, bob, carol, outsider] = await createTestUsers(4);
    aliceClient = authenticateAs(alice);
    carolClient = authenticateAs(carol);
    outsiderClient = authenticateAs(outsider);
  });

  it("returns current totals and accepted members with zero shares", async () => {
    const groupId = await createGroupWithMembers(alice, [bob, carol], "Overview totals");
    await createExpense(alice, {
      groupId,
      totalCents: 6000,
      payload: equalSplitPayload([alice.id, bob.id], 6000),
    });

    const result = await rpc<GroupOverviewResponse>(aliceClient, "get_group_overview", {
      p_group_id: groupId,
    });

    expect(result.overview.spending).toMatchObject({ totalCents: 6000 });
    expect(result.overview.spending?.participants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "user", participantId: alice.id, shareCents: 3000 }),
        expect.objectContaining({ kind: "user", participantId: bob.id, shareCents: 3000 }),
        expect.objectContaining({ kind: "user", participantId: carol.id, shareCents: 0 }),
      ]),
    );
  });

  it("uses the current expense version and reattributes claimed guests", async () => {
    const groupId = await createGroupWithMembers(alice, [bob], "Overview claims");
    const created = await createExpense(alice, {
      groupId,
      totalCents: 9000,
      payload: {
        items: [],
        participants: [
          { kind: "user", userId: alice.id },
          { kind: "user", userId: bob.id },
          { kind: "guest", guestId: null, displayName: "Convidado" },
        ],
        shares: [3000, 3000, 3000],
        payers: [{ participantIndex: 0, amountCents: 9000 }],
        itemAssignments: null,
      },
    });
    const expense = await rpc<{
      current: { payload: { participants: Array<{ kind: string; guestId?: string | null }> } };
    }>(aliceClient, "get_expense", { p_expense_id: created.expenseId });
    const guest = expense.current.payload.participants.find((participant) => participant.kind === "guest");
    if (!guest?.guestId) throw new Error("fixture did not materialize a guest");

    const token = await rpc<{ token: string }>(aliceClient, "create_guest_claim_token", {
      p_guest_id: guest.guestId,
    });
    await rpc(carolClient, "claim_guest", { p_token: token.token });

    const result = await rpc<GroupOverviewResponse>(aliceClient, "get_group_overview", {
      p_group_id: groupId,
    });
    expect(result.overview.spending?.totalCents).toBe(9000);
    expect(result.overview.spending?.participants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "user", participantId: carol.id, shareCents: 3000 }),
      ]),
    );
    expect(result.overview.spending?.participants).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "guest", participantId: guest.guestId })]),
    );
  });

  it("redacts spending for invited members and rejects outsiders", async () => {
    const groupId = await createGroupWithMembers(alice, [bob], "Overview access");
    const inviteResponse = await aliceClient.rpc("invite_member" as never, {
      p_group_id: groupId,
      p_user_id: carol.id,
    } as never);
    expect(inviteResponse.error).toBeNull();

    const invited = await rpc<GroupOverviewResponse>(carolClient, "get_group_overview", {
      p_group_id: groupId,
    });
    expect(invited.overview.spending).toBeNull();
    expect(invited.overview.avatar).toEqual({ kind: "initials" });

    await expectRpcError(
      Promise.resolve(outsiderClient.rpc("get_group_overview" as never, { p_group_id: groupId } as never)),
    ).then((code) => expect(code).toBe("not_a_member"));
  });

  it("keeps legacy group reads on their snapshot wire shape", async () => {
    const groupId = await createGroupWithMembers(alice, [bob], "Overview compatibility");
    const legacy = await rpc<Record<string, unknown>>(aliceClient, "get_group", {
      p_group_id: groupId,
    });

    expect(Object.keys(legacy).sort()).toEqual(
      [
        "balances",
        "dmCounterparty",
        "dmState",
        "expenseCount",
        "group",
        "guests",
        "lastActivityAt",
        "lastEventId",
        "lastMessage",
        "members",
        "pairwiseEdges",
        "recentExpenses",
        "settlements",
        "unreadCount",
      ].sort(),
    );
    expect((legacy.group as Record<string, unknown>).id).toBe(groupId);
  });

  it("includes the same overview wrapper in bootstrap reads", async () => {
    const groupId = await createGroupWithMembers(alice, [bob], "Overview bootstrap");
    const bootstrap = await rpc<{ groups: Array<{ snapshot: { group: { id: string } }; overview: GroupOverview }> }>(
      aliceClient,
      "bootstrap_overview",
      {},
    );
    const group = bootstrap.groups.find((entry) => entry.snapshot.group.id === groupId);
    expect(group?.overview.spending?.totalCents).toBe(0);
    expect(group?.overview.spending?.participants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "user", participantId: alice.id, shareCents: 0 }),
        expect.objectContaining({ kind: "user", participantId: bob.id, shareCents: 0 }),
      ]),
    );
  });
});

describe.skipIf(!isIntegrationTestReady)("encrypted group overview reads", () => {
  it("sums each accepted member's share and leaves invited members out", async () => {
    const [alice, bob, carol, dani] = await createTestUsers(4);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol], invited: [dani] });
    const [aliceActor, bobActor, carolActor] = await Promise.all([
      createE2eeActor(alice),
      createE2eeActor(bob),
      createE2eeActor(carol),
    ]);
    const expense = lunchExpense(groupId, [alice.id, bob.id]);
    await aliceActor.createExpense(expense);
    const state = await aliceActor.sync(groupId);
    const overview = groupSpendingOf(state);
    expect(overview.totalCents).toBe(1600);
    expect(overview.participants).toHaveLength(3);
    expect(overview.participants).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: alice.id, shareCents: 800 },
        { kind: "user", participantId: bob.id, shareCents: 800 },
        { kind: "user", participantId: carol.id, shareCents: 0 },
      ]),
    );
    expect(state.members.get(dani.id)).toBe("invited");
    await expectActorsAgree([aliceActor, bobActor, carolActor], groupId, [expenseFact(expense)]);
  });

  it("reattributes a guest claimed after an edit to the claimer's share", async () => {
    const [alice, bob, carol] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol] });
    const [aliceActor, bobActor, carolActor] = await Promise.all([
      createE2eeActor(alice),
      createE2eeActor(bob),
      createE2eeActor(carol),
    ]);
    const guestId = crypto.randomUUID();
    const expense = splitExpense(
      groupId, [alice.id, bob.id, { guestId, displayName: "Convidada" }], [3000, 3000, 3000],
    );
    const created = await aliceActor.createExpense(expense);
    const edited = await aliceActor.editExpense({
      groupId,
      expenseId: expense.expenseId,
      expectedVersionNo: created.versionNo,
      header: { ...expense.header, totalCents: 6000 },
      payload: {
        ...expense.payload,
        shares: [2000, 2000, 2000],
        payers: [{ participantIndex: 0, amountCents: 6000 }],
      },
    });
    const preview: GuestClaimPreview = { v: 1, displayName: "Convidada", expenseTitle: "Almoço", shareCents: 2000 };
    const credential = await (
      await prepareActorClaim(aliceActor, { groupId, guestId, versionNo: edited.versionNo, epoch: 1, preview })
    ).send();
    await carolActor.claimGuest(credential);
    const overview = groupSpendingOf(await carolActor.sync(groupId));
    expect(overview.totalCents).toBe(6000);
    expect(overview.participants).toHaveLength(3);
    expect(overview.participants).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: alice.id, shareCents: 2000 },
        { kind: "user", participantId: bob.id, shareCents: 2000 },
        { kind: "user", participantId: carol.id, shareCents: 2000 },
      ]),
    );
    await expectActorsAgree([aliceActor, bobActor, carolActor], groupId);
  });

  it("rejects a non-member's encrypted ledger read", async () => {
    const [alice, bob, outsider] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob] });
    expect(
      await expectRpcError(authenticateAs(outsider).rpc("get_ledger_since", { p_group_id: groupId, p_after_seq: 0 })),
    ).toBe("not_a_member");
  });
});
