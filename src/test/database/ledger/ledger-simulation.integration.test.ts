import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";

import { MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { applyExpenseDelta, applySettlementDelta } from "@/test/oracle/apply";
import type { AppendExpenseEditInput, AppendSettlementInput } from "@/ledger/application/write-inputs";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createAcceptedGroupBySql, lunchExpense } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, resetRateLimit, type TestUser } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { assertLedgerInvariants } from "@/test/ledger-invariants";
import { propertyConfig } from "@/test/property";
import { ledgerActionId } from "@/test/walk-driver";
import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";
import type { BalanceRow } from "@/ledger/domain/balances";

type SimCommand =
  | { kind: "create"; participants: number; total: number; withGuest: boolean }
  | { kind: "edit"; expense: number; participants: number; total: number; stale: boolean }
  | { kind: "delete"; expense: number }
  | { kind: "restore"; expense: number }
  | { kind: "settle"; fraction: number; mode: "capped" | "uncapped" | "overpay" }
  | { kind: "void"; settlement: number };

const amount = fc.oneof(fc.constant(1), fc.constant(MAX_EXPENSE_CENTS), fc.integer({ min: 1, max: MAX_EXPENSE_CENTS }));

const command: fc.Arbitrary<SimCommand> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant("create" as const),
      participants: fc.integer({ min: 2, max: 4 }),
      total: amount,
      withGuest: fc.boolean(),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("edit" as const),
      expense: fc.nat({ max: 50 }),
      participants: fc.integer({ min: 2, max: 4 }),
      total: amount,
      stale: fc.boolean(),
    }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("delete" as const), expense: fc.nat({ max: 50 }) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant("restore" as const), expense: fc.nat({ max: 50 }) }) },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant("settle" as const),
      fraction: fc.constantFrom(0.01, 0.5, 1),
      mode: fc.constantFrom("capped", "uncapped", "overpay"),
    }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("void" as const), settlement: fc.nat({ max: 50 }) }) },
);

interface SimExpense {
  id: string;
  versionNo: number;
  status: "active" | "deleted";
  payload: ExpensePayload;
  staleEdit: AppendExpenseEditInput;
}

interface SimSettlement {
  id: string;
  fromUserId: string;
  toUserId: string;
  amountCents: number;
  status: "confirmed" | "voided";
}

function evenSplit(total: number, count: number): number[] {
  const base = Math.floor(total / count);
  const rest = total % count;
  return Array.from({ length: count }, (_, index) => (index < rest ? base + 1 : base));
}

function buildPayload(
  userIds: readonly string[],
  total: number,
  guest: { id: string; name: string } | null,
): ExpensePayload {
  const shares = evenSplit(total, userIds.length + (guest === null ? 0 : 1));
  const participants: ExpensePayload["participants"] = userIds.map((userId) => ({
    kind: "user",
    userId,
  }));
  if (guest !== null) {
    participants.push({ kind: "guest", guestId: guest.id, displayName: guest.name });
  }
  return {
    items: [],
    participants,
    shares,
    payers: [{ participantIndex: 0, amountCents: total }],
    itemAssignments: null,
  };
}

function expectedBalances(expenses: readonly SimExpense[], settlements: readonly SimSettlement[]): BalanceRow[] {
  let balances: BalanceRow[] = [];
  for (const expense of expenses) {
    if (expense.status !== "active") continue;
    balances = applyExpenseDelta(balances, expense.payload, 1);
  }
  for (const settlement of settlements) {
    if (settlement.status !== "confirmed") continue;
    balances = applySettlementDelta(
      balances,
      {
        fromUserId: settlement.fromUserId,
        toUserId: settlement.toUserId,
        amountCents: settlement.amountCents,
      },
      1,
    );
  }
  return balances.sort((a, b) =>
    a.kind === b.kind ? a.participantId.localeCompare(b.participantId) : b.kind.localeCompare(a.kind),
  );
}

function headerFor(title: string, totalCents: number): ExpenseHeader {
  return {
    title,
    occurredOn: "2026-01-01",
    expenseType: "single_amount",
    merchantName: null,
    totalCents,
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
  };
}

describe.skipIf(!isIntegrationTestReady)("ledger simulation", () => {
  let users: TestUser[];
  let actors: E2eeActor[];

  beforeAll(async () => {
    users = await createTestUsers(4);
    actors = await Promise.all(users.map(createE2eeActor));
  });

  it("refuses a sealed edit from an earlier version on the server", async () => {
    const [owner, peer] = actors;
    const groupId = await createAcceptedGroupBySql(users[0], users.slice(1));
    const expense = lunchExpense(groupId, [owner.userId, peer.userId]);
    await owner.createExpense(expense);
    const edit = {
      groupId,
      expenseId: expense.expenseId,
      expectedVersionNo: 1,
      header: expense.header,
      payload: expense.payload,
    };
    const stale = await peer.prepareEdit({ ...edit, header: { ...edit.header, title: "Edição antiga" } });
    const winning = await owner.editExpense({ ...edit, header: { ...edit.header, title: "Edição atual" } });
    await expect(stale.send()).rejects.toMatchObject({ code: "stale_version" });
    await assertLedgerInvariants(actors, groupId);
    const state = await owner.sync(groupId);
    expect(state.lastSeq).toBe(winning.ledgerVersion);
    expect(state.expenses.get(expense.expenseId)?.versions.map(({ versionNo }) => versionNo)).toEqual([1, 2]);
  });

  it("keeps every actor's ledger equal to an independent model of the same commands", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(command, { minLength: 10, maxLength: 40 }), async (commands) => {
        const groupId = await createAcceptedGroupBySql(users[0], users.slice(1));
        const [owner] = actors;
        const memberIds = actors.map(({ userId }) => userId);
        const expenses: SimExpense[] = [];
        const settlements: SimSettlement[] = [];
        const uuidFor = (key: string) => ledgerActionId(groupId, key);

        for (const [step, next] of commands.entries()) {
          if (step % 12 === 0) {
            await Promise.all(actors.map(({ userId }) => resetRateLimit("account_keys.read", userId)));
          }
          const before = expectedBalances(expenses, settlements);

          switch (next.kind) {
            case "create": {
              const expenseId = uuidFor(`expense:${step}`);
              const header = headerFor(`Sim ${step}`, next.total);
              const guest = next.withGuest ? { id: uuidFor(`guest:${step}`), name: `Convidado ${step}` } : null;
              const payload = buildPayload(memberIds.slice(0, next.participants), next.total, guest);
              const staleEdit = { groupId, expenseId, expectedVersionNo: 0, header, payload };
              const ack = await owner.createExpense({
                groupId,
                expenseId,
                clientId: uuidFor(`client:${step}`),
                header,
                payload,
                assignmentRoomId: null,
                receiptAccessKey: null,
              });
              expect(ack.versionNo).toBe(1);
              expenses.push({ id: expenseId, versionNo: 1, status: "active", payload, staleEdit });
              break;
            }

            case "edit": {
              if (expenses.length === 0) break;
              const target = expenses[next.expense % expenses.length];
              if (target.status === "deleted") {
                const sameMoney = { ...target.staleEdit, expectedVersionNo: target.versionNo };
                await expect(owner.editExpense(next.stale ? target.staleEdit : sameMoney)).rejects.toMatchObject({
                  code: "expense_deleted",
                });
                break;
              }
              if (next.stale) {
                await expect(owner.editExpense(target.staleEdit)).rejects.toMatchObject({ code: "stale_version" });
                break;
              }
              const payload = buildPayload(memberIds.slice(0, next.participants), next.total, null);
              const edit = {
                groupId,
                expenseId: target.id,
                expectedVersionNo: target.versionNo,
                header: headerFor(`Sim edit ${step}`, next.total),
                payload,
              };
              const ack = await owner.editExpense(edit);
              expect(ack.versionNo).toBe(target.versionNo + 1);
              target.versionNo += 1;
              target.payload = payload;
              target.staleEdit = edit;
              break;
            }

            case "delete": {
              if (expenses.length === 0) break;
              const target = expenses[next.expense % expenses.length];
              const deletion = owner.deleteExpense({ groupId, expenseId: target.id });
              if (target.status === "deleted") {
                await expect(deletion).rejects.toMatchObject({ code: "expense_deleted" });
              } else {
                expect((await deletion).versionNo).toBe(target.versionNo + 1);
                target.versionNo += 1;
                target.status = "deleted";
              }
              break;
            }

            case "restore": {
              if (expenses.length === 0) break;
              const target = expenses[next.expense % expenses.length];
              const restore = owner.restoreExpense({ groupId, expenseId: target.id });
              if (target.status === "active") {
                await expect(restore).rejects.toMatchObject({ code: "expense_not_deleted" });
              } else {
                expect((await restore).versionNo).toBe(target.versionNo + 1);
                target.versionNo += 1;
                target.status = "active";
              }
              break;
            }

            case "settle": {
              const debtor = before
                .filter((row) => row.kind === "user" && row.netCents < 0)
                .sort((a, b) => a.netCents - b.netCents)[0];
              const creditor = before
                .filter((row) => row.kind === "user" && row.netCents > 0)
                .sort((a, b) => b.netCents - a.netCents)[0];
              if (!debtor || !creditor) break;
              const payable = Math.min(-debtor.netCents, creditor.netCents);
              const amountCents = next.mode === "capped" ? Math.ceil(payable * next.fraction) : payable + 1;
              if (amountCents > MAX_EXPENSE_CENTS) break;

              const actor = actors[memberIds.indexOf(debtor.participantId)];
              const input: AppendSettlementInput = {
                groupId,
                settlementId: uuidFor(`settlement:${step}`),
                operationId: uuidFor(`operation:${step}`),
                fromKind: "user",
                fromId: debtor.participantId,
                toUserId: creditor.participantId,
                amountCents,
                allowOverpay: next.mode === "uncapped",
              };
              if (next.mode === "overpay") {
                const { lastSeq } = await actor.sync(groupId);
                await expect(actor.recordSettlement(input)).rejects.toMatchObject({
                  code: "amount_exceeds_debt",
                  cause: "settlement_overpay",
                });
                expect((await actor.sync(groupId)).lastSeq).toBe(lastSeq);
                const stored = await (await actor.prepareSettlement(input)).send();
                const state = await actor.sync(groupId, stored.ledgerVersion);
                expect(state.settlements.get(input.settlementId)).toMatchObject({
                  seq: stored.ledgerVersion,
                  valid: false,
                  reason: "settlement_overpay",
                });
                break;
              }
              // An uncapped payment past the debt stands for one an older release made, before new ones were limited.
              if (amountCents > -debtor.netCents) await (await actor.prepareSettlement(input)).send();
              else await actor.recordSettlement(input);
              settlements.push({
                id: input.settlementId,
                fromUserId: input.fromId,
                toUserId: input.toUserId,
                amountCents,
                status: "confirmed",
              });
              break;
            }

            case "void": {
              if (settlements.length === 0) break;
              const target = settlements[next.settlement % settlements.length];
              const actor = actors[memberIds.indexOf(target.fromUserId)];
              const voiding = actor.voidSettlement({ groupId, settlementId: target.id });
              if (target.status === "voided") {
                await expect(voiding).rejects.toMatchObject({ code: "settlement_voided" });
              } else {
                await voiding;
                target.status = "voided";
              }
              break;
            }
          }

          await assertLedgerInvariants(actors, groupId);
          const projection = owner.projection(groupId);
          expect(projection.balances).toEqual(expectedBalances(expenses, settlements));
          expect(
            projection.expenses.map(({ expenseId, versionNo, lifecycle }) => [expenseId, versionNo, lifecycle]),
          ).toEqual(expenses.map(({ id, versionNo, status }) => [id, versionNo, status]).sort());
          expect(projection.settlements.map(({ id, voided }) => [id, voided])).toEqual(
            settlements.map(({ id, status }) => [id, status === "voided"]).sort(),
          );
        }
      }),
      propertyConfig(15),
    );
  }, 600_000);
});
