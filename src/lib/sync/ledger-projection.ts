import { balancesOf, pairwiseEdgesOf, type GroupLedgerState } from "@/lib/ledger/facts/fold";
import {
  expenseHealthOf,
  expenseSummariesOf,
  groupSpendingOf,
  guestsOf,
  settlementsOf,
  type ContentVersions,
} from "@/lib/ledger/facts/projection";
import { groupSnapshotOf } from "@/stores/app-store-merge";
import type {
  ExpenseReadHealth, GroupEvent, GroupLedgerMetadata, GroupSnapshot, LedgerEvent, UserProfile,
} from "@/types/ledger";
import type { CachedGroupLedger } from "./ledger-cache";

export const RECENT_EXPENSES = 20;
const RECENT_SETTLEMENTS = 50;

export type GroupProjection = { snapshot: GroupSnapshot; health: Record<string, ExpenseReadHealth> };

export function ledgerProfiles(meta: GroupLedgerMetadata): Map<string, UserProfile> {
  const profiles = new Map(meta.formerMembers.map((profile) => [profile.id, profile]));
  for (const member of meta.members) profiles.set(member.userId, member.user);
  return profiles;
}

/**
 * The store snapshot of an accepted member's ledger: money from the fold,
 * structure from metadata, and the same bounded newest expenses and
 * confirmed settlements the server snapshot carries.
 */
export function projectGroup(input: {
  meta: GroupLedgerMetadata;
  ledger: CachedGroupLedger;
  contents: ContentVersions;
  viewerId: string;
}): GroupProjection {
  const { meta, contents, viewerId } = input;
  const { state } = input.ledger;
  const recentExpenses = expenseSummariesOf({ state, contents, viewerId }).slice(0, RECENT_EXPENSES);
  const health: Record<string, ExpenseReadHealth> = {};
  for (const { id } of recentExpenses) {
    const expenseHealth = expenseHealthOf({ state, contents, expenseId: id, chainValid: null });
    if (expenseHealth !== null) health[id] = expenseHealth;
  }
  let expenseCount = 0;
  for (const entry of state.expenses.values()) {
    if (entry.current?.lifecycle === "active" && !entry.unsupported) expenseCount += 1;
  }
  const money = {
    balances: balancesOf(state),
    guests: guestsOf(state),
    settlements: settlementsOf(state).filter(({ status }) => status === "confirmed").slice(0, RECENT_SETTLEMENTS),
    recentExpenses,
    expenseCount,
    pairwiseEdges: pairwiseEdgesOf(state),
    spending: meta.group.kind === "dm" ? null : groupSpendingOf(state, ledgerProfiles(meta)),
  };
  return { snapshot: groupSnapshotOf({ meta, money, viewerId }), health };
}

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
  if (settlement.fromKind !== "user") return untitled;
  const { fromId, toUserId, amountCents } = settlement;
  return {
    ...untitled,
    subjectUserId: event.actorId === fromId ? toUserId : fromId,
    payload: { amountCents, fromUserId: fromId, toUserId },
  };
}
