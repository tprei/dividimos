import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createE2eeActor, createGroup, createTestUsers, withPg, type TestUser } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { propertyConfig } from "@/test/property";
import type { BalanceRow, Transfer } from "@/types/ledger";
import { transfersFromBalances } from "./transfers";
import type { GuestClaimPreview } from "@/lib/e2ee/claim-preview";
import { transfersOf } from "@/lib/ledger/facts/fold";
import { projectTransfers } from "@/lib/ledger/model";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, expenseFact, payment, paymentFact, splitExpense } from "@/test/e2ee-actor-fixtures";

const MAX_MAGNITUDE = 500_000_000;

function zeroSumLedger(userIds: readonly string[]): fc.Arbitrary<BalanceRow[]> {
  return fc
    .array(
      fc.record({
        guest: fc.boolean(),
        guestId: fc.uuid(),
        userPick: fc.nat({ max: Math.max(0, userIds.length - 1) }),
        netCents: fc.integer({ min: -MAX_MAGNITUDE, max: MAX_MAGNITUDE }),
      }),
      { minLength: 2, maxLength: 9 },
    )
    .map((rows): BalanceRow[] => {
      const seen = new Set<string>();
      const slots = rows.flatMap((row) => {
        const kind = row.guest ? ("guest" as const) : ("user" as const);
        const participantId = row.guest ? row.guestId : userIds[row.userPick];
        const key = `${kind}:${participantId}`;
        if (seen.has(key)) return [];
        seen.add(key);
        return [{ kind, participantId, netCents: row.netCents }];
      });
      const head = slots.slice(0, -1);
      const closing = 0 - head.reduce((sum, slot) => sum + slot.netCents, 0);
      const ledger = [...head, { ...slots[slots.length - 1], netCents: closing }];
      // The projection never holds a zero net: recompute_group_balances ends
      // with HAVING SUM(delta) <> 0 and group_balances_nonzero rejects one
      // outright. Dropping zeros leaves the ledger balanced and leaves only
      // ledgers the database could have written itself, which is what this
      // property is here to compare against.
      return ledger.filter((row) => row.netCents !== 0);
    })
    .filter(
      (rows) =>
        rows.length >= 2 && Math.abs(rows[rows.length - 1].netCents) <= MAX_MAGNITUDE,
    );
}

describe.skipIf(!isIntegrationTestReady)("group_transfers SQL vs TypeScript parity", () => {
  let users: TestUser[] = [];
  let groupId = "";

  beforeAll(async () => {
    users = await createTestUsers(8);
    groupId = (await createGroup(users[0], "parity")).groupId;
  });

  afterAll(async () => {
    if (!groupId) return;
    await withPg((client) =>
      client.query("DELETE FROM public.groups WHERE id = $1", [groupId]),
    );
  });

  it("minimizes the same transfers as transfersFromBalances", async () => {
    await withPg(async (client) => {
      await fc.assert(
        fc.asyncProperty(
          zeroSumLedger(users.map((user) => user.id)),
          async (balances) => {
            await client.query("DELETE FROM public.group_balances WHERE group_id = $1", [
              groupId,
            ]);

            const params: unknown[] = [groupId];
            const placeholders = balances.map((row, index) => {
              const offset = 1 + index * 3;
              params.push(row.kind, row.participantId, row.netCents);
              return `($1, $${offset + 1}::public.participant_kind, $${offset + 2}::uuid, $${offset + 3}::bigint)`;
            });
            await client.query(
              "INSERT INTO public.group_balances (group_id, kind, participant_id, net_cents) " +
                `VALUES ${placeholders.join(", ")}`,
              params,
            );

            const result = await client.query<{
              from_kind: BalanceRow["kind"];
              from_id: string;
              to_id: string;
              amount_cents: string;
            }>(
              "SELECT from_kind, from_id, to_id, amount_cents FROM public.group_transfers($1)",
              [groupId],
            );
            const sqlTransfers: Transfer[] = result.rows.map((row) => ({
              fromKind: row.from_kind,
              fromId: row.from_id,
              toId: row.to_id,
              amountCents: Number(row.amount_cents),
            }));

            expect(sqlTransfers).toEqual(transfersFromBalances(balances));
          },
        ),
        propertyConfig(200),
      );
    });
  });
});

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
    const facts = [expenseFact(expense)];
    expect(projectTransfers(facts)).toEqual(transfersOf(state));
    await expectActorsAgree([anaActor, brunoActor, carlaActor], groupId, facts);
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
    const facts = [expenseFact(expense), paymentFact(settlement)];
    expect(projectTransfers(facts)).toEqual(transfersOf(state));
    await expectActorsAgree([anaActor, brunoActor, carlaActor], groupId, facts);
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
