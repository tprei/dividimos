import type { TypedExpense } from "@/expenses/domain/parsed-expense";
import { allocateEvenly } from "@/shared/kernel/allocation";
import { todayIsoDate } from "@/shared/kernel/dates";
import type { DivisionMethod, ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";
import type { Me, Person } from "@/people/domain/person";

export function dmExpenseHeader(title: string, totalCents: number, merchantName: string | null): ExpenseHeader {
  return {
    occurredOn: todayIsoDate(),
    title,
    merchantName,
    expenseType: "single_amount",
    totalCents,
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
  };
}

export interface QuickGuest {
  id: string;
  name: string;
}

interface QuickPayload {
  userIds: readonly string[];
  guests?: readonly QuickGuest[];
  /** Centavos per person, in the order of `userIds` and then of `guests`. */
  shares: number[];
  payerId: string;
  totalCents: number;
}

export function dmExpensePayload({ userIds, guests = [], shares, payerId, totalCents }: QuickPayload): ExpensePayload {
  return {
    items: [],
    participants: [
      ...userIds.map((userId) => ({ kind: "user" as const, userId })),
      ...guests.map(({ id, name }) => ({ kind: "guest" as const, guestId: id, displayName: name })),
    ],
    shares,
    payers: [{ participantIndex: userIds.indexOf(payerId), amountCents: totalCents }],
    itemAssignments: null,
  };
}

function normalizeHandle(handle: string): string {
  return handle.trim().replace(/^@/, "").toLowerCase();
}

export interface ResolvedDraftActors {
  participantIds: [string, string];
  payerId: string;
}

export type DraftActorResolution =
  { kind: "resolved"; actors: ResolvedDraftActors } | { kind: "error"; message: string };

function actorResolutionError(message: string): DraftActorResolution {
  return { kind: "error", message };
}

function resolveActorHandle(rawHandle: string, me: Me, counterparty: Person): string | null | "equal_handles" {
  const normalized = normalizeHandle(rawHandle);
  const meHandle = normalizeHandle(me.handle);
  const counterpartyHandle = normalizeHandle(counterparty.handle);
  if (meHandle === counterpartyHandle) return "equal_handles";
  if (normalized === "self" || normalized === meHandle) return me.id;
  if (normalized === counterpartyHandle) return counterparty.id;
  return null;
}

function validateExplicitActors(handles: Array<string | null>, me: Me, counterparty: Person): DraftActorResolution {
  const ids: string[] = [];
  for (const handle of handles) {
    if (handle === null) return actorResolutionError("Não consegui identificar todas as pessoas.");
    const id = resolveActorHandle(handle, me, counterparty);
    if (id === "equal_handles") {
      return actorResolutionError("Os handles da conversa precisam ser diferentes.");
    }
    if (id === null) return actorResolutionError("Não consegui identificar todas as pessoas.");
    if (ids.includes(id)) return actorResolutionError("A mesma pessoa apareceu mais de uma vez.");
    ids.push(id);
  }

  const isImplicitCurrentUserOnly = ids.length === 1 && ids[0] === counterparty.id;
  if (!isImplicitCurrentUserOnly && (ids.length !== 2 || !ids.includes(me.id) || !ids.includes(counterparty.id))) {
    return actorResolutionError("A conta precisa ter exatamente as duas pessoas da conversa.");
  }
  return {
    kind: "resolved",
    actors: { participantIds: [me.id, counterparty.id], payerId: me.id },
  };
}

export function resolveDraftActors(result: TypedExpense, me: Me, counterparty: Person): DraftActorResolution {
  const meHandle = normalizeHandle(me.handle);
  const counterpartyHandle = normalizeHandle(counterparty.handle);
  if (meHandle === counterpartyHandle) {
    return actorResolutionError("Os handles da conversa precisam ser diferentes.");
  }

  let actors: ResolvedDraftActors = {
    participantIds: [me.id, counterparty.id],
    payerId: me.id,
  };

  if (result.participants.length > 0) {
    if (result.participants.some((participant) => participant.confidence === "low")) {
      return actorResolutionError("Não consegui identificar todas as pessoas.");
    }
    const participantResolution = validateExplicitActors(
      result.participants.map((participant) => participant.matchedHandle),
      me,
      counterparty,
    );
    if (participantResolution.kind === "error") return participantResolution;
    actors = participantResolution.actors;
  }

  if (result.splitType === "custom") {
    const allocationResolution = validateExplicitActors(
      result.allocations.map((allocation) => allocation.participantHandle),
      me,
      counterparty,
    );
    if (allocationResolution.kind === "error") return allocationResolution;
    actors = allocationResolution.actors;
  }

  if (result.payerHandle !== null && result.payerHandle.trim() !== "") {
    const payerId = resolveActorHandle(result.payerHandle, me, counterparty);
    if (payerId === "equal_handles") {
      return actorResolutionError("Os handles da conversa precisam ser diferentes.");
    }
    if (payerId === null) return actorResolutionError("Não consegui identificar quem pagou.");
    actors.payerId = payerId;
  }

  return { kind: "resolved", actors };
}

export type PairShares = [myCents: number, otherCents: number];

export function typedShares(result: TypedExpense, me: Me, counterparty: Person): PairShares | null {
  let myShare: number | null = null;
  let otherShare: number | null = null;
  for (const allocation of result.allocations) {
    const actorId = resolveActorHandle(allocation.participantHandle, me, counterparty);
    if (actorId === me.id) myShare = allocation.shareAmountCents;
    if (actorId === counterparty.id) otherShare = allocation.shareAmountCents;
  }
  return myShare === null || otherShare === null ? null : [myShare, otherShare];
}

export function wizardUrl(
  groupId: string,
  result: TypedExpense,
  actors?: ResolvedDraftActors,
  shares: PairShares | null = null,
): string {
  const params = new URLSearchParams({
    groupId,
    title: result.title,
    amount: String(result.amountCents),
    type: result.expenseType,
  });
  if (actors) {
    params.set("participantIds", actors.participantIds.join(","));
    params.set("payerId", actors.payerId);
  }
  if (shares) params.set("shares", shares.join(","));
  return `/app/bill/new?${params.toString()}`;
}

export type DraftExpenseResolution =
  | { kind: "ready"; header: ExpenseHeader; payload: ExpensePayload }
  | { kind: "wizard"; url: string }
  | { kind: "error"; message: string };

export function resolveDraftExpense(
  groupId: string,
  me: Me,
  counterparty: Person,
  result: TypedExpense,
): DraftExpenseResolution {
  const actorResolution = resolveDraftActors(result, me, counterparty);
  if (actorResolution.kind === "error") return actorResolution;
  const actors = actorResolution.actors;

  if (result.expenseType === "itemized") {
    return { kind: "wizard", url: wizardUrl(groupId, result, actors) };
  }

  const totalCents = result.amountCents;
  let shares: PairShares;

  if (result.splitType === "custom") {
    const typed = typedShares(result, me, counterparty);
    if (typed === null) return { kind: "error", message: "Não consegui resolver as partes da conta." };
    shares = typed;
  } else if (result.splitType === "equal") {
    const amounts = allocateEvenly(totalCents, 2);
    if (!amounts.ok) return { kind: "error", message: "Não foi possível dividir o valor." };
    shares = [amounts.value[0], amounts.value[1]];
  } else {
    return { kind: "error", message: "Não consegui resolver a divisão da conta." };
  }

  const header = dmExpenseHeader(result.title || "Conta", totalCents, result.merchantName);
  const payload = dmExpensePayload({
    userIds: [me.id, counterparty.id],
    shares,
    payerId: actors.payerId,
    totalCents,
  });

  return { kind: "ready", header, payload };
}

/** One expense typed in a chat, ready to be saved. */
export type DmExpenseSend = { groupId: string; header: ExpenseHeader; payload: ExpensePayload };

export type WizardHandoff = { error: string } | { redirect: string };

/** What a form becomes: an expense, a refusal, or a trip to the full wizard. */
export type DmBuild = { sent: DmExpenseSend } | WizardHandoff;

/** A split as the form holds it, enough to show it again exactly as it was sent. */
export interface QuickSplitForm {
  title: string;
  totalCents: number;
  payerId: string;
  mode: DivisionMethod;
  included: readonly string[];
  basisPointsById: Readonly<Record<string, number>>;
  /** What each included person ends up with under the mode. */
  centsById: Readonly<Record<string, number>>;
}
