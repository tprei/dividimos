import { describe, expect, it } from "vitest";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  rpcDecoded,
  withPg,
} from "@/test/integration-helpers";
import type { GuestClaimPreview } from "@/lib/e2ee/claim-preview";
import { decodeGroupLedgerMetadata, decodeLedgerBootstrap } from "@/lib/ledger/decode-group-overview";
import { groupSpendingOf } from "@/lib/ledger/facts/fold";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { actorRpcValue } from "@/test/e2ee-actor-rpc";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, expenseFact, lunchExpense, splitExpense } from "@/test/e2ee-actor-fixtures";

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

  it("shows accepted members the emoji avatar and invited viewers structural metadata only", async () => {
    const [alice, bob, dani] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob], invited: [dani], name: "Avatar" });
    await withPg((db) => db.query("update public.groups set avatar_emoji = $2 where id = $1", [groupId, "🍕"]));

    const accepted = await rpcDecoded(
      authenticateAs(alice),
      "get_group_ledger_metadata",
      { p_group_id: groupId },
      decodeGroupLedgerMetadata,
    );
    expect(accepted.avatar).toEqual({ kind: "emoji", emoji: "🍕" });

    const invited = await rpcDecoded(
      authenticateAs(dani),
      "get_group_ledger_metadata",
      { p_group_id: groupId },
      decodeGroupLedgerMetadata,
    );
    expect(invited).toMatchObject({
      avatar: { kind: "initials" },
      lastEventId: 0,
      lastMessage: null,
      unreadCount: 0,
      lastActivityAt: null,
      formerMembers: [],
    });
    expect(invited.members.map(({ userId }) => userId).sort()).toEqual([alice.id, dani.id].sort());
  });

  it("bootstraps each keyed group only for its owner, accepted and invited members", async () => {
    const [alice, bob, dani, outsider] = await createTestUsers(4);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob], invited: [dani], name: "Escopo" });
    const scoped = await Promise.all([alice, bob, dani, outsider].map(async (user) => {
      const boot = actorRpcValue(await authenticateAs(user).rpc("bootstrap_ledger"), decodeLedgerBootstrap);
      return boot.groups.map(({ group }) => group.id);
    }));
    expect(scoped).toEqual([[groupId], [groupId], [groupId], []]);
  });
});
