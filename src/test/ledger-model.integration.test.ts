import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import { allocateByWeights } from "@/shared/kernel/allocation";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createAcceptedGroupBySql } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, resetRateLimit, type TestUser } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { propertyConfig } from "@/test/property";
import { ledgerActionId } from "@/test/walk-driver";
import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";
import type { ExpenseFact, LedgerFact } from "@/test/ledger-model";

interface ExpenseSpec {
  participants: number[];
  weights: number[];
  totalCents: number;
  splitPayers: boolean;
  edit: boolean;
  remove: boolean;
  restore: boolean;
}

interface SettlementSpec {
  from: number;
  to: number;
  amountCents: number;
  voided: boolean;
}

interface ScriptSpec {
  expenses: ExpenseSpec[];
  settlements: SettlementSpec[];
}

const USER_COUNT = 4;

const expenseSpec = fc
  .record({
    participants: fc.uniqueArray(fc.nat({ max: USER_COUNT - 1 }), {
      minLength: 2,
      maxLength: USER_COUNT,
    }),
    weights: fc.array(fc.integer({ min: 1, max: 9 }), { minLength: USER_COUNT, maxLength: USER_COUNT }),
    totalCents: fc.integer({ min: 100, max: 50_000 }),
    splitPayers: fc.boolean(),
    edit: fc.boolean(),
    remove: fc.boolean(),
    restore: fc.boolean(),
  })
  .map((spec): ExpenseSpec => ({ ...spec, weights: spec.weights.slice(0, spec.participants.length) }));

const settlementSpec = fc
  .record({
    from: fc.nat({ max: USER_COUNT - 1 }),
    offset: fc.nat({ max: USER_COUNT - 2 }),
    amountCents: fc.integer({ min: 1, max: 20_000 }),
    voided: fc.boolean(),
  })
  .map(({ from, offset, amountCents, voided }): SettlementSpec => ({
    from,
    to: (from + 1 + offset) % USER_COUNT,
    amountCents,
    voided,
  }));

const scriptSpec = fc.record({
  expenses: fc.array(expenseSpec, { minLength: 1, maxLength: 4 }),
  settlements: fc.array(settlementSpec, { maxLength: 3 }),
});

function sharesFor(totalCents: number, weights: number[]): number[] {
  const allocated = allocateByWeights(totalCents, weights);
  if (!allocated.ok) {
    throw new Error(`share allocation failed: ${allocated.issue.code}`);
  }
  return [...allocated.value];
}

function payloadFor(userIds: string[], shares: number[], payers: ExpensePayload["payers"]): ExpensePayload {
  return {
    items: [],
    participants: userIds.map((userId) => ({ kind: "user", userId })),
    shares,
    payers,
    itemAssignments: null,
  };
}

function rowsFor(
  userIds: string[],
  shares: number[],
  payers: { participantIndex: number; amountCents: number }[],
): ExpenseFact["rows"] {
  return userIds.map((participantId, index) => ({
    participantId,
    shareCents: shares[index],
    paidCents: payers
      .filter((payer) => payer.participantIndex === index)
      .reduce((sum, payer) => sum + payer.amountCents, 0),
  }));
}

describe.skipIf(!isIntegrationTestReady)("ledger model parity", () => {
  let users: TestUser[];
  let actors: E2eeActor[];

  beforeAll(async () => {
    users = await createTestUsers(USER_COUNT);
    actors = await Promise.all(users.map(createE2eeActor));
  });

  async function applyScript(groupId: string, script: ScriptSpec): Promise<LedgerFact[]> {
    const facts: LedgerFact[] = [];

    for (const [index, spec] of script.expenses.entries()) {
      const participantIds = spec.participants.map((position) => actors[position].userId);
      const actor = actors[spec.participants[0]];
      const shares = sharesFor(spec.totalCents, spec.weights);
      const firstPaid = spec.splitPayers ? Math.max(1, Math.floor(spec.totalCents / 2)) : spec.totalCents;
      const payers = spec.splitPayers
        ? [
            { participantIndex: 0, amountCents: firstPaid },
            { participantIndex: 1, amountCents: spec.totalCents - firstPaid },
          ].filter((payer) => payer.amountCents > 0)
        : [{ participantIndex: 0, amountCents: spec.totalCents }];

      const expenseId = ledgerActionId(groupId, `expense:${index}`);
      const clientId = ledgerActionId(groupId, `client:${index}`);
      const header: ExpenseHeader = {
        title: `Parity ${index}`,
        occurredOn: "2026-01-01",
        expenseType: "single_amount",
        merchantName: null,
        totalCents: spec.totalCents,
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        discountCents: 0,
      };
      const created = await actor.createExpense({
        groupId,
        expenseId,
        clientId,
        header,
        assignmentRoomId: null,
        receiptAccessKey: null,
        payload: payloadFor(participantIds, shares, payers),
      });

      let rows = rowsFor(participantIds, shares, payers);
      expect(created.versionNo).toBe(1);
      let versionNo = 1;

      if (spec.edit && shares[0] > 1) {
        const edited = [...shares];
        edited[0] -= 1;
        edited[1] += 1;
        await actor.editExpense({
          groupId,
          expenseId,
          expectedVersionNo: versionNo,
          header: { ...header, title: `${header.title} revisado` },
          payload: payloadFor(participantIds, edited, payers),
        });
        rows = rowsFor(participantIds, edited, payers);
        versionNo += 1;
      }

      let status: ExpenseFact["status"] = "active";
      if (spec.remove) {
        await actor.deleteExpense({ groupId, expenseId });
        versionNo += 1;
        status = "deleted";

        if (spec.restore) {
          await actor.restoreExpense({ groupId, expenseId });
          versionNo += 1;
          status = "active";
        }
      }

      facts.push({
        kind: "expense",
        expenseId,
        clientId,
        status,
        versionNo,
        rows,
      });
    }

    for (const [index, spec] of script.settlements.entries()) {
      const payer = actors[spec.from];
      const payee = actors[spec.to];
      const settlementId = ledgerActionId(groupId, `settlement:${index}`);
      const operationId = ledgerActionId(groupId, `operation:${index}`);
      // The model pays any amount to anyone, which only releases before the debt limit wrote.
      const paid = await payer.prepareSettlement({
        groupId,
        settlementId,
        operationId,
        fromKind: "user",
        fromId: payer.userId,
        toUserId: payee.userId,
        amountCents: spec.amountCents,
        allowOverpay: true,
      });
      await paid.send();
      if (spec.voided) {
        await payer.voidSettlement({ groupId, settlementId });
      }

      facts.push({
        kind: "settlement",
        settlementId,
        operationId,
        status: spec.voided ? "voided" : "confirmed",
        fromUserId: payer.userId,
        toUserId: payee.userId,
        amountCents: spec.amountCents,
      });
    }

    return facts;
  }

  it("matches the model's balances, edges, versions, tombstones and allocations", async () => {
    await fc.assert(
      fc.asyncProperty(scriptSpec, async (script) => {
        await Promise.all(actors.map(({ userId }) => resetRateLimit("account_keys.read", userId)));
        const groupId = await createAcceptedGroupBySql(users[0], users.slice(1), "Parity");
        const facts = await applyScript(groupId, script);
        const projection = await expectActorsAgree(actors, groupId, facts);

        expect(projection.expenses).toEqual(
          facts
            .flatMap((fact) =>
              fact.kind === "expense"
                ? [
                    {
                      expenseId: fact.expenseId,
                      versionNo: fact.versionNo,
                      lifecycle: fact.status,
                      shares: fact.rows
                        .map(({ participantId: id, shareCents, paidCents }) => ({
                          kind: "user",
                          id,
                          shareCents,
                          paidCents,
                        }))
                        .sort((a, b) => a.id.localeCompare(b.id)),
                    },
                  ]
                : [],
            )
            .sort((a, b) => a.expenseId.localeCompare(b.expenseId)),
        );
        expect(projection.settlements).toEqual(
          facts
            .flatMap((fact) =>
              fact.kind === "settlement"
                ? [
                    {
                      id: fact.settlementId,
                      fromKind: "user",
                      fromId: fact.fromUserId,
                      toUserId: fact.toUserId,
                      amountCents: fact.amountCents,
                      voided: fact.status === "voided",
                    },
                  ]
                : [],
            )
            .sort((a, b) => a.id.localeCompare(b.id)),
        );
      }),
      propertyConfig(50),
    );
  }, 600_000);
});
