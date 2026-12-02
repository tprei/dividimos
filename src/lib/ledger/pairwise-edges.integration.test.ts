import { describe, expect, it } from "vitest";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { createE2eeActor, createTestUsers } from "@/test/integration-helpers";
import type { GuestClaimPreview } from "@/lib/e2ee/claim-preview";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import {
  createKeyedGroup, expenseFact, lunchExpenseWithGuest, payment, paymentFact, splitExpense,
} from "@/test/e2ee-actor-fixtures";

async function nettedGroup() {
  const [a, b, c] = await createTestUsers(3);
  const groupId = await createKeyedGroup({ owner: a, accepted: [b, c] });
  const [aActor, bActor, cActor] = await Promise.all([
    createE2eeActor(a),
    createE2eeActor(b),
    createE2eeActor(c),
  ]);
  const jantar = splitExpense(groupId, [a.id, b.id, c.id], [3000, 3000, 3000]);
  const uber = splitExpense(groupId, [b.id, a.id], [1500, 1500]);
  const cinema = splitExpense(groupId, [c.id, a.id], [2000, 2000]);
  await aActor.createExpense(jantar);
  await bActor.createExpense(uber);
  await cActor.createExpense(cinema);
  const expenses = [expenseFact(jantar), expenseFact(uber), expenseFact(cinema)];
  return { a, b, c, groupId, aActor, bActor, cActor, expenses };
}

describe.skipIf(!isIntegrationTestReady)("encrypted group pairwise edges", () => {
  it("nets each pair across expenses, then applies a payment to its pair", async () => {
    const { a, b, c, groupId, aActor, bActor, cActor, expenses } = await nettedGroup();
    const before = await expectActorsAgree([aActor, bActor, cActor], groupId, expenses);
    expect(before.pairwiseEdges).toHaveLength(2);
    expect(before.pairwiseEdges).toEqual(
      expect.arrayContaining([
        { fromKind: "user", fromId: b.id, toId: a.id, amountCents: 1500 },
        { fromKind: "user", fromId: c.id, toId: a.id, amountCents: 1000 },
      ]),
    );
    expect(before.balances).toHaveLength(3);
    expect(before.balances).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: a.id, netCents: 2500 },
        { kind: "user", participantId: b.id, netCents: -1500 },
        { kind: "user", participantId: c.id, netCents: -1000 },
      ]),
    );
    const settlement = payment({ groupId, fromId: b.id, toUserId: a.id, amountCents: 1500 });
    await bActor.recordSettlement(settlement);
    const after = await expectActorsAgree(
      [aActor, bActor, cActor],
      groupId,
      [...expenses, paymentFact(settlement)],
    );
    expect(after.pairwiseEdges).toEqual([{ fromKind: "user", fromId: c.id, toId: a.id, amountCents: 1000 }]);
  });

  it("applies a settlement the creditor records to the pair it touches and drops settled pairs", async () => {
    const { a, b, c, groupId, aActor, bActor, cActor, expenses } = await nettedGroup();
    const before = await expectActorsAgree([aActor, bActor, cActor], groupId, expenses);
    expect(before.pairwiseEdges).toContainEqual({ fromKind: "user", fromId: b.id, toId: a.id, amountCents: 1500 });
    const settlement = payment({ groupId, fromId: b.id, toUserId: a.id, amountCents: 1500 });
    await aActor.recordSettlement(settlement);
    const after = await expectActorsAgree(
      [aActor, bActor, cActor],
      groupId,
      [...expenses, paymentFact(settlement)],
    );
    expect(after.pairwiseEdges).toEqual([{ fromKind: "user", fromId: c.id, toId: a.id, amountCents: 1000 }]);
    expect(after.balances).toHaveLength(2);
    expect(after.balances).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: a.id, netCents: 1000 },
        { kind: "user", participantId: c.id, netCents: -1000 },
      ]),
    );
  });

  it("moves a claimed guest's pair edge onto the claimer", async () => {
    const [a, b, c] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: a, accepted: [b, c] });
    const [aActor, bActor, cActor] = await Promise.all([
      createE2eeActor(a),
      createE2eeActor(b),
      createE2eeActor(c),
    ]);
    const guestId = crypto.randomUUID();
    const created = await aActor.createExpense(lunchExpenseWithGuest({ groupId, payerId: a.id, guestId }));
    const before = await expectActorsAgree([aActor, bActor, cActor], groupId);
    expect(before.pairwiseEdges).toEqual([{ fromKind: "guest", fromId: guestId, toId: a.id, amountCents: 800 }]);
    const preview: GuestClaimPreview = { v: 1, displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 };
    const credential = await (
      await prepareActorClaim(aActor, { groupId, guestId, versionNo: created.versionNo, epoch: 1, preview })
    ).send();
    await cActor.claimGuest(credential);
    const after = await expectActorsAgree([aActor, bActor, cActor], groupId);
    expect(after.pairwiseEdges).toEqual([{ fromKind: "user", fromId: c.id, toId: a.id, amountCents: 800 }]);
  });
});
