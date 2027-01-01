import { createHash } from "node:crypto";
import type { ExpensePayload, ParticipantRef } from "@/ledger/domain/expense-record";
import type { BalanceRow, Transfer } from "@/ledger/domain/balances";
import { type LedgerFact, projectBalances, projectPairwiseEdges } from "@/test/ledger-model";
import type { ExpensePlan, WalkAction } from "@/test/ledger-walk";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expensePayload, expenseHeader } from "@/test/fixtures";
import { RequestError } from "@/shared/kernel/request-error";
import type { AppendSettlementInput } from "@/ledger/application/write-inputs";

function payloadOf(
  memberIds: readonly string[],
  participants: readonly number[],
  shares: readonly number[],
  payers: readonly { participantIndex: number; amountCents: number }[],
): ExpensePayload {
  const refs: ParticipantRef[] = participants.map((member) => ({
    kind: "user",
    userId: memberIds[member],
  }));
  return expensePayload({ participants: refs, shares: [...shares], payers: payers.map((payer) => ({ ...payer })) });
}

async function expectRefusedAboveDebt(actor: E2eeActor, payment: AppendSettlementInput): Promise<void> {
  try {
    await actor.recordSettlement(payment);
  } catch (error) {
    if (error instanceof RequestError && error.code === "amount_exceeds_debt") return;
    throw error;
  }
  throw new Error(`a payment of ${payment.amountCents} above the debt was accepted`);
}

export interface WalkTarget {
  groupId: string;
  memberIds: readonly string[];
  actorFor(member: number): E2eeActor | Promise<E2eeActor>;
  uuidFor(key: string): string;
  occurredOn: string;
}

export function ledgerActionId(groupId: string, key: string): string {
  const hex = createHash("sha256").update(`${groupId}:${key}`).digest("hex");
  const variant = ((Number.parseInt(hex[16], 16) & 3) | 8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export class WalkRun {
  private readonly expenses = new Map<string, { plan: ExpensePlan; expenseId: string; versionNo: number }>();
  private readonly settlements = new Map<string, string>();

  constructor(private readonly target: WalkTarget) {}

  async apply(action: WalkAction): Promise<void> {
    const { groupId, memberIds, uuidFor, occurredOn } = this.target;
    const actor = await this.target.actorFor(action.actor);
    switch (action.kind) {
      case "create": {
        const { plan } = action;
        const { expenseId, versionNo } = await actor.createExpense({
          groupId,
          expenseId: uuidFor(`expense:${action.key}`),
          clientId: uuidFor(action.key),
          assignmentRoomId: null,
          receiptAccessKey: null,
          header: expenseHeader({ title: plan.title, occurredOn, totalCents: plan.totalCents }),
          payload: payloadOf(memberIds, plan.participants, plan.shares, plan.payers),
        });
        this.expenses.set(action.key, { plan, expenseId, versionNo });
        break;
      }
      case "edit":
      case "delete":
      case "restore": {
        const expense = this.expenses.get(action.targetKey);
        if (!expense) throw new Error(`journey ${action.key} refers to unknown expense ${action.targetKey}`);
        const { plan, expenseId, versionNo } = expense;
        const ack =
          action.kind === "edit"
            ? await actor.editExpense({
                groupId,
                expenseId,
                expectedVersionNo: versionNo,
                header: expenseHeader({ title: action.title, occurredOn, totalCents: plan.totalCents }),
                payload: payloadOf(memberIds, plan.participants, action.shares, plan.payers),
              })
            : action.kind === "delete"
              ? await actor.deleteExpense({ groupId, expenseId })
              : await actor.restoreExpense({ groupId, expenseId });
        expense.versionNo = ack.versionNo;
        break;
      }
      case "settle": {
        const payment: AppendSettlementInput = {
          groupId,
          settlementId: uuidFor(`settlement:${action.key}`),
          operationId: uuidFor(action.key),
          fromKind: "user",
          fromId: memberIds[action.from],
          toUserId: memberIds[action.to],
          amountCents: action.amountCents,
          allowOverpay: action.allowOverpay,
        };
        if (action.aboveDebt) {
          await expectRefusedAboveDebt(actor, payment);
          break;
        }
        const { settlementId } = await actor.recordSettlement(payment);
        this.settlements.set(action.key, settlementId);
        break;
      }
      case "void": {
        const settlementId = this.settlements.get(action.targetKey);
        if (!settlementId) throw new Error(`journey ${action.key} voids unknown settlement ${action.targetKey}`);
        await actor.voidSettlement({ groupId, settlementId });
        break;
      }
    }
  }
}

/**
 * Compares a group snapshot with the model. Returns null when they agree and
 * a message naming both sides when they do not.
 */
export function compareToModel(
  snapshot: { balances: BalanceRow[]; pairwiseEdges: Transfer[] },
  facts: readonly LedgerFact[],
): string | null {
  const expectedBalances = projectBalances(facts);
  if (JSON.stringify(snapshot.balances) !== JSON.stringify(expectedBalances)) {
    return `balances expected ${JSON.stringify(expectedBalances)} ` + `got ${JSON.stringify(snapshot.balances)}`;
  }
  const expectedEdges = projectPairwiseEdges(facts);
  if (JSON.stringify(snapshot.pairwiseEdges) !== JSON.stringify(expectedEdges)) {
    return (
      `pairwise edges expected ${JSON.stringify(expectedEdges)} ` + `got ${JSON.stringify(snapshot.pairwiseEdges)}`
    );
  }
  return null;
}
