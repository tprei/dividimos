import {
  dmExpenseHeader,
  dmExpensePayload,
  resolveDraftActors,
  resolveDraftExpense,
  type DmBuild,
  type QuickSplitResult,
} from "@/conversations/domain/quick-expense";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";
import type { Me, Person } from "@/people/domain/person";

function resolveQuickSplitActors(
  result: QuickSplitResult,
  me: Me,
  counterparty: Person,
): {
  kind: "resolved";
  myShare: number;
  otherShare: number;
  payerIndex: 0 | 1;
} | { kind: "error"; message: string } {
  if (result.payerId !== me.id && result.payerId !== counterparty.id) {
    return { kind: "error", message: "Não consegui identificar quem pagou." };
  }
  if (result.shares.length !== 2) {
    return { kind: "error", message: "Não consegui resolver as partes da conta." };
  }
  const seen = new Set<string>();
  for (const share of result.shares) {
    if (share.userId !== me.id && share.userId !== counterparty.id) {
      return { kind: "error", message: "A divisão tem uma pessoa que não está na conversa." };
    }
    if (seen.has(share.userId)) {
      return { kind: "error", message: "A mesma pessoa apareceu mais de uma vez." };
    }
    seen.add(share.userId);
  }
  const myShare = result.shares.find((share) => share.userId === me.id)?.shareAmountCents;
  const otherShare = result.shares.find(
    (share) => share.userId === counterparty.id,
  )?.shareAmountCents;
  if (myShare === undefined || otherShare === undefined) {
    return { kind: "error", message: "A divisão precisa incluir as duas pessoas da conversa." };
  }
  if (myShare + otherShare !== result.amountCents) {
    return { kind: "error", message: "As partes não fecham com o valor total." };
  }
  return {
    kind: "resolved",
    myShare,
    otherShare,
    payerIndex: result.payerId === me.id ? 0 : 1,
  };
}

export function buildChargeSend(
  groupId: string,
  result: TypedExpense,
  me: Me,
  counterparty: Person,
): DmBuild {
  const actorResult = resolveDraftActors({ ...result, splitType: "equal" }, me, counterparty);
  if (actorResult.kind === "error") return { error: actorResult.message };
  const payerIsSelf = actorResult.actors.payerId === me.id;
  return {
    sent: {
      groupId,
      header: dmExpenseHeader(result.title || "Cobrança", result.amountCents, null),
      payload: dmExpensePayload(
        me,
        counterparty.id,
        payerIsSelf ? [0, result.amountCents] : [result.amountCents, 0],
        payerIsSelf ? 0 : 1,
        result.amountCents,
      ),
    },
  };
}

export function buildSplitSend(
  groupId: string,
  result: QuickSplitResult,
  me: Me,
  counterparty: Person,
): DmBuild {
  const actorResult = resolveQuickSplitActors(result, me, counterparty);
  if (actorResult.kind === "error") return { error: actorResult.message };
  return {
    sent: {
      groupId,
      header: dmExpenseHeader(result.title, result.amountCents, null),
      payload: dmExpensePayload(
        me,
        counterparty.id,
        [actorResult.myShare, actorResult.otherShare],
        actorResult.payerIndex,
        result.amountCents,
      ),
    },
  };
}

export function buildDraftSend(
  groupId: string,
  result: TypedExpense,
  me: Me,
  counterparty: Person,
): DmBuild {
  const resolution = resolveDraftExpense(groupId, me, counterparty, result);
  if (resolution.kind === "wizard") return { redirect: resolution.url };
  if (resolution.kind === "error") return { error: resolution.message };
  return { sent: { groupId, header: resolution.header, payload: resolution.payload } };
}
