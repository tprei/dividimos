import { describe, expect, it } from "vitest";

import { createE2eeActor, createTestUsers } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { GuestClaimPreview } from "@/lib/e2ee/claim-preview";
import { transfersOf } from "@/lib/ledger/facts/fold";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, payment, splitExpense } from "@/test/e2ee-actor-fixtures";

describe.skipIf(!isIntegrationTestReady)("encrypted group transfers", () => {
  it("routes unequal debts to the payer in the fold's order", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const [anaActor, brunoActor, carlaActor] = await Promise.all([
      createE2eeActor(ana),
      createE2eeActor(bruno),
      createE2eeActor(carla),
    ]);
    const expense = splitExpense(groupId, [ana.id, bruno.id, carla.id], [1000, 2000, 6000]);
    await anaActor.createExpense(expense);
    const state = await anaActor.sync(groupId);
    expect(transfersOf(state)).toEqual([
      { fromKind: "user", fromId: carla.id, toId: ana.id, amountCents: 6000 },
      { fromKind: "user", fromId: bruno.id, toId: ana.id, amountCents: 2000 },
    ]);
    const projection = await expectActorsAgree([anaActor, brunoActor, carlaActor], groupId);
    expect(projection.balances).toHaveLength(3);
    expect(projection.balances).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: ana.id, netCents: 8000 },
        { kind: "user", participantId: bruno.id, netCents: -2000 },
        { kind: "user", participantId: carla.id, netCents: -6000 },
      ]),
    );
  });

  it("removes a settled debt from the transfer set", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const [anaActor, brunoActor, carlaActor] = await Promise.all([
      createE2eeActor(ana),
      createE2eeActor(bruno),
      createE2eeActor(carla),
    ]);
    const expense = splitExpense(groupId, [ana.id, bruno.id, carla.id], [1000, 2000, 6000]);
    await anaActor.createExpense(expense);
    const settlement = payment({ groupId, fromId: carla.id, toUserId: ana.id, amountCents: 6000 });
    await carlaActor.recordSettlement(settlement);
    const state = await anaActor.sync(groupId);
    expect(transfersOf(state)).toEqual([{ fromKind: "user", fromId: bruno.id, toId: ana.id, amountCents: 2000 }]);
    const projection = await expectActorsAgree([anaActor, brunoActor, carlaActor], groupId);
    expect(projection.balances).toHaveLength(2);
    expect(projection.balances).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: ana.id, netCents: 2000 },
        { kind: "user", participantId: bruno.id, netCents: -2000 },
      ]),
    );
  });

  it("moves a claimed guest's transfer onto the claimer", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    const [anaActor, brunoActor, carlaActor] = await Promise.all([
      createE2eeActor(ana),
      createE2eeActor(bruno),
      createE2eeActor(carla),
    ]);
    const guestId = crypto.randomUUID();
    const expense = splitExpense(
      groupId, [ana.id, bruno.id, { guestId, displayName: "Convidada" }], [1000, 2000, 6000],
    );
    const created = await anaActor.createExpense(expense);
    expect(transfersOf(await anaActor.sync(groupId))).toEqual([
      { fromKind: "guest", fromId: guestId, toId: ana.id, amountCents: 6000 },
      { fromKind: "user", fromId: bruno.id, toId: ana.id, amountCents: 2000 },
    ]);
    const preview: GuestClaimPreview = { v: 1, displayName: "Convidada", expenseTitle: "Almoço", shareCents: 6000 };
    const credential = await (
      await prepareActorClaim(anaActor, { groupId, guestId, versionNo: created.versionNo, epoch: 1, preview })
    ).send();
    await carlaActor.claimGuest(credential);
    expect(transfersOf(await carlaActor.sync(groupId))).toEqual([
      { fromKind: "user", fromId: carla.id, toId: ana.id, amountCents: 6000 },
      { fromKind: "user", fromId: bruno.id, toId: ana.id, amountCents: 2000 },
    ]);
    await expectActorsAgree([anaActor, brunoActor, carlaActor], groupId);
  });
});
