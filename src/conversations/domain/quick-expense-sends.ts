import {
  dmExpenseHeader,
  dmExpensePayload,
  resolveDraftActors,
  resolveDraftExpense,
  type DmBuild,
  type QuickSplitForm,
} from "@/conversations/domain/quick-expense";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";
import type { Me, Person } from "@/people/domain/person";

export function buildChargeSend(
  groupId: string,
  result: TypedExpense,
  me: Me,
  counterparty: Person,
): DmBuild {
  const actorResult = resolveDraftActors({ ...result, splitType: "equal" }, me, counterparty);
  if (actorResult.kind === "error") return { error: actorResult.message };
  const { payerId } = actorResult.actors;
  return {
    sent: {
      groupId,
      header: dmExpenseHeader(result.title || "Cobrança", result.amountCents, null),
      payload: dmExpensePayload({
        userIds: [me.id, counterparty.id],
        shares: payerId === me.id ? [0, result.amountCents] : [result.amountCents, 0],
        payerId,
        totalCents: result.amountCents,
      }),
    },
  };
}

/** Whoever paid is part of the bill even when they consumed nothing. */
export function buildSplitSend(groupId: string, form: QuickSplitForm, peopleIds: readonly string[]): DmBuild {
  const { title, totalCents, payerId, included, centsById } = form;
  if (!peopleIds.includes(payerId)) return { error: "Quem pagou não participa mais daqui." };
  if (included.some((id) => !peopleIds.includes(id))) {
    return { error: "A divisão tem uma pessoa que não participa mais daqui." };
  }
  const userIds = peopleIds.filter((id) => id === payerId || included.includes(id));
  const shares = userIds.map((id) => (included.includes(id) ? centsById[id] ?? 0 : 0));
  if (shares.reduce((sum, cents) => sum + cents, 0) !== totalCents) {
    return { error: "As partes não fecham com o valor total." };
  }
  return {
    sent: {
      groupId,
      header: dmExpenseHeader(title.trim(), totalCents, null),
      payload: dmExpensePayload({ userIds, shares, payerId, totalCents }),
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
