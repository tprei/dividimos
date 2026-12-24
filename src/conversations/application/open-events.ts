import type { LedgerEvent, GroupEvent } from "@/conversations/domain/message";
import type { GroupLedgerState } from "@/ledger/domain/fold";
import type { ContentVersions } from "@/ledger/domain/ledger-views";
import { contentsFor } from "@/ledger/application/ready-ledger";
import { type ExpenseVersionRef, syncGroupLedger } from "@/ledger/application/load-ledger";
import { LedgerError } from "@/shared/kernel/request-error";

/**
 * The store event for a ledger event, judged by the exact fact it records:
 * null when the fold rejected that fact, and no title while the fact lies
 * beyond the readable fold or carries an unsupported schema. The title is
 * the expense's current one, as the server used to send it; a payment
 * between members carries its verified parties and amount the same way, and
 * names the actor's counterparty as its subject.
 */
export function storeEventOf(input: {
  event: LedgerEvent;
  state: GroupLedgerState | null;
  contents: ContentVersions;
}): GroupEvent | null {
  const { ledgerPosition: position, ...event } = input.event;
  const untitled: GroupEvent = { ...event, expenseTitle: null };
  const { state } = input;
  if (position === null || state === null || position.seq > state.lastSeq) return untitled;
  if (event.expenseId !== null && position.versionNo !== null) {
    const entry = state.expenses.get(event.expenseId);
    const record = entry?.versions.find(({ seq, versionNo }) => seq === position.seq && versionNo === position.versionNo);
    if (entry === undefined || record === undefined) return null;
    if (!record.valid) return record.reason === "unsupported_schema" ? untitled : null;
    const head = entry.current === null ? null : input.contents.get(event.expenseId)?.get(entry.current.versionNo);
    return { ...event, expenseTitle: head?.title ?? null };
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
  const { fromKind, fromId, toUserId, amountCents } = settlement;
  let subjectUserId: string | null = null;
  if (fromKind === "user") subjectUserId = event.actorId === fromId ? toUserId : fromId;
  return {
    ...untitled,
    subjectUserId,
    payload: { amountCents, fromKind, fromId, toUserId },
  };
}

export type EventContext = { state: GroupLedgerState; contents: ContentVersions };

export async function eventContext(
  groupId: string,
  events: readonly LedgerEvent[],
  open: (groupId: string, refs: readonly ExpenseVersionRef[]) => Promise<ContentVersions>,
): Promise<EventContext> {
  const { state } = await syncGroupLedger(groupId);
  const heads = new Map<string, number>();
  for (const event of events) {
    if (event.groupId !== groupId || event.expenseId === null) continue;
    const current = state.expenses.get(event.expenseId)?.current;
    if (current) heads.set(event.expenseId, current.versionNo);
  }
  const refs = [...heads].map(([expenseId, versionNo]) => ({ expenseId, versionNo }));
  return { state, contents: await open(groupId, refs) };
}

export async function contentsWhileLocked(
  groupId: string,
  refs: readonly ExpenseVersionRef[],
): Promise<ContentVersions> {
  try {
    return await contentsFor(groupId, refs);
  } catch (error) {
    if (error instanceof LedgerError && error.code === "group_locked") return new Map();
    throw error;
  }
}

export function storedEvents(
  events: readonly LedgerEvent[],
  contexts: ReadonlyMap<string, EventContext>,
): GroupEvent[] {
  return events.flatMap((event) => {
    const context = contexts.get(event.groupId);
    const stored = storeEventOf({ event, state: context?.state ?? null, contents: context?.contents ?? new Map() });
    return stored === null ? [] : [stored];
  });
}
