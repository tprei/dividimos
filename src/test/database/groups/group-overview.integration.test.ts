import { describe, expect, it } from "vitest";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  type TestUser,
} from "@/test/integration-helpers";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { fromBase64Url, toPgBytea } from "@/shared/kernel/bytes";
import { openGroupProfile, sealGroupProfile } from "@/groups/infrastructure/group-profile-format";
import { type GroupProfileV1 } from "@/groups/domain/group-profile";
import { openInviteKeyring } from "@/keys/infrastructure/invite-keyring";
import { readFixtureBootstrap, readFixtureMetadata } from "@/test/chat-fixture";
import { groupSpendingOf } from "@/ledger/domain/group-spending";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, expenseFact, lunchExpense, splitExpense } from "@/test/e2ee-actor-fixtures";

async function epochOneKey(user: TestUser, groupId: string): Promise<CryptoKey> {
  const { sealed, linkKey } = await (await createE2eeActor(user)).sealLinkKeyring(groupId);
  const epochs = await openInviteKeyring(groupId, fromBase64Url(linkKey), sealed);
  const epochOne = epochs.find(({ epoch }) => epoch === 1);
  if (epochOne === undefined) throw new Error(`user ${user.id} cannot open epoch 1 of ${groupId}`);
  return importAeadKey(epochOne.key);
}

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
        { kind: "user", participantId: alice.id, shareCents: 800, paidCents: 1600 },
        { kind: "user", participantId: bob.id, shareCents: 800, paidCents: 0 },
        { kind: "user", participantId: carol.id, shareCents: 0, paidCents: 0 },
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
      groupId,
      [alice.id, bob.id, { guestId, displayName: "Convidada" }],
      [3000, 3000, 3000],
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
    const preview = { displayName: "Convidada", expenseTitle: "Almoço", shareCents: 2000 };
    const credential = await (
      await prepareActorClaim(aliceActor, { groupId, guestId, versionNo: edited.versionNo, epoch: 1, preview })
    ).send();
    await carolActor.claimGuest(credential);
    const overview = groupSpendingOf(await carolActor.sync(groupId));
    expect(overview.totalCents).toBe(6000);
    expect(overview.participants).toHaveLength(3);
    expect(overview.participants).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: alice.id, shareCents: 2000, paidCents: 6000 },
        { kind: "user", participantId: bob.id, shareCents: 2000, paidCents: 0 },
        { kind: "user", participantId: carol.id, shareCents: 2000, paidCents: 0 },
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

  it("returns the same sealed profile to accepted and invited viewers and opens its emoji avatar for accepted members", async () => {
    const [alice, bob, dani] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob], invited: [dani], name: "Avatar" });
    const key = await epochOneKey(alice, groupId);
    const profile: GroupProfileV1 = { v: 1, name: "Avatar", avatar: { kind: "emoji", emoji: "🍕" } };
    const ct = await sealGroupProfile({ groupId, epoch: 1, revision: 2, key, value: profile });
    const { error } = await authenticateAs(alice).rpc("set_group_avatar", {
      p_group_id: groupId,
      p_expected_profile_revision: 1,
      p_profile_epoch: 1,
      p_profile_ct: toPgBytea(ct),
    });
    expect(error).toBeNull();

    const accepted = await readFixtureMetadata(authenticateAs(bob), groupId);
    expect(accepted.profile).toEqual({ epoch: 1, revision: 2, ct: toPgBytea(ct) });
    const bobKey = await epochOneKey(bob, groupId);
    await expect(openGroupProfile({ groupId, epoch: 1, revision: 2, key: bobKey, ct })).resolves.toEqual(profile);

    const invited = await readFixtureMetadata(authenticateAs(dani), groupId);
    expect(invited).toMatchObject({
      profile: { epoch: 1, revision: 2, ct: toPgBytea(ct) },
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
    const scoped = await Promise.all(
      [alice, bob, dani, outsider].map(async (user) => {
        const boot = await readFixtureBootstrap(authenticateAs(user));
        return boot.groups.map(({ group }) => group.id);
      }),
    );
    expect(scoped).toEqual([[groupId], [groupId], [groupId], []]);
  });
});
