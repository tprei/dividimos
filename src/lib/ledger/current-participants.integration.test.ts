import { beforeAll, describe, expect, it } from "vitest";
import type { GuestClaimPreview } from "@/lib/e2ee/claim-preview";
import { expenseShareOf } from "@/lib/ledger/facts/fold";
import type { AppendNewExpenseInput } from "@/lib/sync/ledger-write";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import type { ActorProjection } from "@/test/e2ee-actor-projection";
import {
  createE2eeActor,
  createTestUsers,
  equalSplitPayload,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { assertLedgerInvariantsAfterEach } from "@/test/ledger-invariants";
import type { ExpenseHeader, ExpensePayload } from "@/types/ledger";

assertLedgerInvariantsAfterEach();

interface QueryPlanRow {
  "QUERY PLAN": string;
}

type ShareRow = ActorProjection["expenses"][number]["shares"][number];

const claimPreview: GuestClaimPreview = { v: 1, displayName: "Visitante", expenseTitle: "Churrasco", shareCents: 2000 };

function expenseHeader(title: string, totalCents: number): ExpenseHeader {
  return {
    occurredOn: "2026-11-26",
    title,
    merchantName: null,
    expenseType: "single_amount",
    totalCents,
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
  };
}

function newExpense(
  groupId: string,
  expenseId: string,
  header: ExpenseHeader,
  payload: ExpensePayload,
): AppendNewExpenseInput {
  return { groupId, expenseId, clientId: crypto.randomUUID(), assignmentRoomId: null, receiptAccessKey: null, header, payload };
}

function expenseRow(projection: ActorProjection, expenseId: string) {
  const row = projection.expenses.find((expense) => expense.expenseId === expenseId);
  if (row === undefined) throw new Error(`expense ${expenseId} is missing from the projection`);
  return row;
}

function expectShares(projection: ActorProjection, expenseId: string, expected: ShareRow[]) {
  const { shares } = expenseRow(projection, expenseId);
  expect(shares).toHaveLength(expected.length);
  expect(shares).toEqual(expect.arrayContaining(expected));
}

describe.skipIf(!isIntegrationTestReady)("current expense participants", () => {
  let alice: TestUser;
  let bob: TestUser;
  let carol: TestUser;
  let outsider: TestUser;
  let aliceActor: E2eeActor;
  let bobActor: E2eeActor;
  let carolActor: E2eeActor;
  let outsiderActor: E2eeActor;

  beforeAll(async () => {
    [alice, bob, carol, outsider] = await createTestUsers(4);
    [aliceActor, bobActor, carolActor, outsiderActor] = await Promise.all([
      createE2eeActor(alice),
      createE2eeActor(bob),
      createE2eeActor(carol),
      createE2eeActor(outsider),
    ]);
  });

  it("derives participants for single-payer user expense", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol] });
    const expenseId = crypto.randomUUID();
    await aliceActor.createExpense(newExpense(
      groupId,
      expenseId,
      expenseHeader("Aluguel", 9000),
      equalSplitPayload([alice.id, bob.id, carol.id], 9000),
    ));
    const projection = await expectActorsAgree([aliceActor, bobActor, carolActor], groupId);
    expectShares(projection, expenseId, [
      { kind: "user", id: alice.id, shareCents: 3000, paidCents: 9000 },
      { kind: "user", id: bob.id, shareCents: 3000, paidCents: 0 },
      { kind: "user", id: carol.id, shareCents: 3000, paidCents: 0 },
    ]);
  });

  it("derives participants for multi-payer expense", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol] });
    const expenseId = crypto.randomUUID();
    await aliceActor.createExpense(newExpense(groupId, expenseId, expenseHeader("Mercado", 10000), {
      items: [],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bob.id },
        { kind: "user", userId: carol.id },
      ],
      shares: [3000, 3000, 4000],
      payers: [
        { participantIndex: 0, amountCents: 6000 },
        { participantIndex: 1, amountCents: 4000 },
      ],
      itemAssignments: null,
    }));
    const projection = await expectActorsAgree([aliceActor, bobActor, carolActor], groupId);
    expectShares(projection, expenseId, [
      { kind: "user", id: alice.id, shareCents: 3000, paidCents: 6000 },
      { kind: "user", id: bob.id, shareCents: 3000, paidCents: 4000 },
      { kind: "user", id: carol.id, shareCents: 4000, paidCents: 0 },
    ]);
  });

  it("derives participants for unclaimed guest expense", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol] });
    const expenseId = crypto.randomUUID();
    const guestId = crypto.randomUUID();
    await aliceActor.createExpense(newExpense(groupId, expenseId, expenseHeader("Padaria", 6000), {
      items: [],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bob.id },
        { kind: "guest", guestId, displayName: "Convidado 1" },
      ],
      shares: [2000, 2000, 2000],
      payers: [{ participantIndex: 0, amountCents: 6000 }],
      itemAssignments: null,
    }));
    const projection = await expectActorsAgree([aliceActor, bobActor, carolActor], groupId);
    expectShares(projection, expenseId, [
      { kind: "user", id: alice.id, shareCents: 2000, paidCents: 6000 },
      { kind: "user", id: bob.id, shareCents: 2000, paidCents: 0 },
      { kind: "guest", id: guestId, shareCents: 2000, paidCents: 0 },
    ]);
    expect((await aliceActor.sync(groupId)).guestClaims.get(guestId)).toBeUndefined();
  });

  it("derives participants across guest claim and subsequent edits", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol] });
    const expenseId = crypto.randomUUID();
    const guestId = crypto.randomUUID();
    await aliceActor.createExpense(newExpense(groupId, expenseId, expenseHeader("Churrasco", 6000), {
      items: [],
      participants: [
        { kind: "user", userId: alice.id },
        { kind: "user", userId: bob.id },
        { kind: "guest", guestId, displayName: "Visitante" },
      ],
      shares: [2000, 2000, 2000],
      payers: [{ participantIndex: 0, amountCents: 6000 }],
      itemAssignments: null,
    }));

    const credential = await (await prepareActorClaim(aliceActor, {
      groupId,
      guestId,
      versionNo: 1,
      epoch: 1,
      preview: claimPreview,
    })).send();
    await outsiderActor.claimGuest(credential);

    const everyone = [aliceActor, bobActor, carolActor, outsiderActor];
    const claimed = await expectActorsAgree(everyone, groupId);
    expectShares(claimed, expenseId, [
      { kind: "user", id: alice.id, shareCents: 2000, paidCents: 6000 },
      { kind: "user", id: bob.id, shareCents: 2000, paidCents: 0 },
      { kind: "guest", id: guestId, shareCents: 2000, paidCents: 0 },
    ]);
    expect(claimed.balances).toContainEqual({ kind: "user", participantId: outsider.id, netCents: -2000 });
    expect(claimed.balances).not.toContainEqual(expect.objectContaining({ participantId: guestId }));
    const claimedState = await aliceActor.sync(groupId);
    expect(claimedState.guestClaims.get(guestId)).toBe(outsider.id);
    expect(expenseShareOf(claimedState, expenseId, outsider.id)).toEqual({ myShareCents: 2000, myPaidCents: 0 });

    await aliceActor.editExpense({
      expenseId,
      groupId,
      expectedVersionNo: 1,
      header: expenseHeader("Churrasco Atualizado", 9000),
      payload: {
        items: [],
        participants: [
          { kind: "user", userId: alice.id },
          { kind: "user", userId: bob.id },
          { kind: "user", userId: outsider.id },
        ],
        shares: [3000, 3000, 3000],
        payers: [{ participantIndex: 0, amountCents: 9000 }],
        itemAssignments: null,
      },
    });
    expectShares(await expectActorsAgree(everyone, groupId), expenseId, [
      { kind: "user", id: alice.id, shareCents: 3000, paidCents: 9000 },
      { kind: "user", id: bob.id, shareCents: 3000, paidCents: 0 },
      { kind: "user", id: outsider.id, shareCents: 3000, paidCents: 0 },
    ]);

    await aliceActor.editExpense({
      expenseId,
      groupId,
      expectedVersionNo: 2,
      header: expenseHeader("Churrasco Sem Visitante", 6000),
      payload: {
        items: [],
        participants: [
          { kind: "user", userId: alice.id },
          { kind: "user", userId: bob.id },
        ],
        shares: [3000, 3000],
        payers: [{ participantIndex: 0, amountCents: 6000 }],
        itemAssignments: null,
      },
    });
    expectShares(await expectActorsAgree(everyone, groupId), expenseId, [
      { kind: "user", id: alice.id, shareCents: 3000, paidCents: 6000 },
      { kind: "user", id: bob.id, shareCents: 3000, paidCents: 0 },
    ]);
  });

  it("produces zero active participant rows for deleted expenses", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol] });
    const expenseId = crypto.randomUUID();
    await aliceActor.createExpense(newExpense(
      groupId,
      expenseId,
      expenseHeader("Para deletar", 3000),
      equalSplitPayload([alice.id, bob.id], 3000),
    ));
    await aliceActor.deleteExpense({ expenseId, groupId });
    const projection = await expectActorsAgree([aliceActor, bobActor, carolActor], groupId);
    expect(expenseRow(projection, expenseId).lifecycle).toBe("deleted");
    expect(projection.expenses.filter(({ lifecycle }) => lifecycle === "active")).toEqual([]);
    expect(projection.balances).toEqual([]);
    const state = await aliceActor.sync(groupId);
    expect(expenseShareOf(state, expenseId, alice.id)).toEqual({ myShareCents: 0, myPaidCents: 0 });
    expect(expenseShareOf(state, expenseId, bob.id)).toEqual({ myShareCents: 0, myPaidCents: 0 });
  });

  it("pushes group and expense predicates into indexed scans without full payload expansion", async () => {
    const groupId = await createKeyedGroup({ owner: alice, accepted: [bob, carol] });
    await withPg(async (pg) => {
      await pg.query("SET enable_seqscan = off");
      const { rows } = await pg.query<QueryPlanRow>(
        `EXPLAIN (COSTS OFF)
         SELECT e.id, v.money_ct
         FROM public.ledger_expenses e
         JOIN public.ledger_expense_versions v
           ON v.expense_id = e.id AND v.version_no = e.current_version_no
         WHERE e.group_id = $1
         ORDER BY e.created_at DESC, e.id DESC`,
        [groupId],
      );
      const plan = rows.map((row) => row["QUERY PLAN"]).join("\n");
      expect(plan).not.toMatch(/Seq Scan/);
      expect(plan).toMatch(/ledger_expenses_group_contents_idx/);
      expect(plan).toMatch(/ledger_expense_versions_pkey/);
    });
  });
});
