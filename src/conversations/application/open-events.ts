import type { LedgerEvent, GroupEvent } from "@/conversations/domain/message";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import { payerOf } from "@/ledger/domain/group-balances";
import type { ContentVersions } from "@/ledger/domain/ledger-views";
import { billMoneyOf, type PaymentOutcome, paymentOutcomesOf } from "@/ledger/domain/event-money";
import { contentsFor, ledgerThrough } from "@/ledger/application/ready-ledger";
import type { ExpenseVersionRef } from "@/ledger/application/load-ledger";
import { RequestError } from "@/shared/kernel/request-error";

/**
 * The store event for a ledger event, judged by the exact fact it records:
 * null when the fold rejected that fact, and no title while the fact lies
 * beyond the readable fold or carries an unsupported schema. The title is
 * the expense's current one, while its money is that of the version the event
 * recorded; a payment carries its verified parties and amount, what it
 * cleared, and names the actor's counterparty as its subject.
 */
export function storeEventOf(input: { event: LedgerEvent; context: EventContext | null }): GroupEvent | null {
  const { ledgerPosition: position, ...event } = input.event;
  const untitled: GroupEvent = { ...event, expenseTitle: null };
  if (position === null || input.context === null) return untitled;
  const { state, contents, outcomes, viewerId } = input.context;
  if (position.seq > state.lastSeq) return untitled;
  if (event.expenseId !== null && position.versionNo !== null) {
    const entry = state.expenses.get(event.expenseId);
    const record = entry?.versions.find(
      ({ seq, versionNo }) => seq === position.seq && versionNo === position.versionNo,
    );
    if (entry === undefined || record === undefined) return null;
    if (!record.valid) return record.reason === "unsupported_schema" ? untitled : null;
    const head = entry.current === null ? null : contents.get(event.expenseId)?.get(entry.current.versionNo);
    const bill = billMoneyOf(state, event.expenseId, position.versionNo, viewerId) ?? undefined;
    return { ...event, expenseTitle: head?.title ?? null, bill };
  }
  if (event.settlementId === null) return untitled;
  const settlement = state.settlements.get(event.settlementId);
  if (settlement === undefined) return null;
  if (event.kind === "settlement_voided") {
    if (settlement.voidSeq !== position.seq) return null;
  } else {
    if (settlement.seq !== position.seq) return null;
    if (!settlement.valid) return settlement.reason === "unsupported_schema" ? untitled : null;
  }
  const { toUserId, amountCents } = settlement;
  const { fromKind, fromId } = payerOf(state, settlement);
  let subjectUserId: string | null = null;
  if (fromKind === "user") subjectUserId = event.actorId === fromId ? toUserId : fromId;
  return {
    ...untitled,
    subjectUserId,
    payload: { amountCents, fromKind, fromId, toUserId },
    clears: event.kind === "settlement_recorded" ? outcomes.get(event.settlementId) : undefined,
  };
}

export type EventContext = {
  viewerId: string;
  state: GroupLedgerState;
  contents: ContentVersions;
  outcomes: ReadonlyMap<string, PaymentOutcome>;
};

export async function eventContext(
  viewerId: string,
  groupId: string,
  events: readonly LedgerEvent[],
  open: (groupId: string, refs: readonly ExpenseVersionRef[]) => Promise<ContentVersions>,
): Promise<EventContext> {
  const recorded = events.map((event) => (event.groupId === groupId ? (event.ledgerPosition?.seq ?? 0) : 0));
  const state = await ledgerThrough(groupId, Math.max(0, ...recorded));
  const heads = new Map<string, number>();
  for (const event of events) {
    if (event.groupId !== groupId || event.expenseId === null) continue;
    const current = state.expenses.get(event.expenseId)?.current;
    if (current) heads.set(event.expenseId, current.versionNo);
  }
  const refs = [...heads].map(([expenseId, versionNo]) => ({ expenseId, versionNo }));
  const paid = events.some((event) => event.groupId === groupId && event.settlementId !== null);
  return {
    viewerId,
    state,
    contents: await open(groupId, refs),
    outcomes: paid ? paymentOutcomesOf(state) : new Map(),
  };
}

export async function contentsWhileLocked(
  groupId: string,
  refs: readonly ExpenseVersionRef[],
): Promise<ContentVersions> {
  try {
    return await contentsFor(groupId, refs);
  } catch (error) {
    if (error instanceof RequestError && error.code === "group_locked") return new Map();
    throw error;
  }
}

export function storedEvents(
  events: readonly LedgerEvent[],
  contexts: ReadonlyMap<string, EventContext>,
): GroupEvent[] {
  return events.flatMap((event) => {
    const stored = storeEventOf({ event, context: contexts.get(event.groupId) ?? null });
    return stored === null ? [] : [stored];
  });
}
