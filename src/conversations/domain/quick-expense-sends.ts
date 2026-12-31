import {
  dmExpenseHeader,
  dmExpensePayload,
  resolveDraftActors,
  resolveDraftExpense,
  typedShares,
  wizardUrl,
  type DmBuild,
  type PairShares,
  type QuickGuest,
  type QuickSplitForm,
  type WizardHandoff,
} from "@/conversations/domain/quick-expense";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";
import type { Me, Person } from "@/people/domain/person";

function chargeShares(amountCents: number, payerId: string, me: Me): PairShares {
  return payerId === me.id ? [0, amountCents] : [amountCents, 0];
}

export function buildChargeSend(groupId: string, result: TypedExpense, me: Me, counterparty: Person): DmBuild {
  const actorResult = resolveDraftActors({ ...result, splitType: "equal" }, me, counterparty);
  if (actorResult.kind === "error") return { error: actorResult.message };
  const { payerId } = actorResult.actors;
  return {
    sent: {
      groupId,
      header: dmExpenseHeader(result.title || "Cobrança", result.amountCents, null),
      payload: dmExpensePayload({
        userIds: [me.id, counterparty.id],
        shares: chargeShares(result.amountCents, payerId, me),
        payerId,
        totalCents: result.amountCents,
      }),
    },
  };
}

export function chargeToWizard(groupId: string, result: TypedExpense, me: Me, counterparty: Person): WizardHandoff {
  const resolution = resolveDraftActors(result, me, counterparty);
  if (resolution.kind === "error") return { error: resolution.message };
  const { actors } = resolution;
  return { redirect: wizardUrl(groupId, result, actors, chargeShares(result.amountCents, actors.payerId, me)) };
}

export function draftToWizard(groupId: string, result: TypedExpense, me: Me, counterparty: Person): WizardHandoff {
  const resolution = resolveDraftActors(result, me, counterparty);
  if (resolution.kind === "error") return { error: resolution.message };
  const shares = result.splitType === "custom" ? typedShares(result, me, counterparty) : null;
  return { redirect: wizardUrl(groupId, result, resolution.actors, shares) };
}

/** Whoever paid is part of the bill even when they consumed nothing. */
export function buildSplitSend(
  groupId: string,
  form: QuickSplitForm,
  peopleIds: readonly string[],
  groupGuests: readonly QuickGuest[] = [],
): DmBuild {
  const { title, totalCents, payerId, included, centsById } = form;
  if (!peopleIds.includes(payerId)) return { error: "Quem pagou não participa mais daqui." };
  const isGuest = (id: string) => groupGuests.some((guest) => guest.id === id);
  if (included.some((id) => !peopleIds.includes(id) && !isGuest(id))) {
    return { error: "A divisão tem uma pessoa que não participa mais daqui." };
  }
  const userIds = peopleIds.filter((id) => id === payerId || included.includes(id));
  const guests = groupGuests.filter(({ id }) => included.includes(id));
  const shares = [...userIds, ...guests.map(({ id }) => id)].map((id) =>
    included.includes(id) ? (centsById[id] ?? 0) : 0,
  );
  if (shares.reduce((sum, cents) => sum + cents, 0) !== totalCents) {
    return { error: "As partes não fecham com o valor total." };
  }
  return {
    sent: {
      groupId,
      header: dmExpenseHeader(title.trim(), totalCents, null),
      payload: dmExpensePayload({ userIds, guests, shares, payerId, totalCents }),
    },
  };
}

export function buildDraftSend(groupId: string, result: TypedExpense, me: Me, counterparty: Person): DmBuild {
  const resolution = resolveDraftExpense(groupId, me, counterparty, result);
  if (resolution.kind === "wizard") return { redirect: resolution.url };
  if (resolution.kind === "error") return { error: resolution.message };
  return { sent: { groupId, header: resolution.header, payload: resolution.payload } };
}
