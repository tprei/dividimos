import { balancesOf, pairwiseEdgesOf, type GroupLedgerState } from "@/lib/ledger/facts/fold";
import {
  expenseHealthOf,
  expenseSummariesOf,
  formerGuestsOf,
  groupSpendingOf,
  guestsOf,
  settlementsOf,
  type ContentVersions,
} from "@/lib/ledger/facts/projection";
import { groupSnapshotOf, type OpenedGroupMetadata } from "@/groups/domain/group-snapshot";
import type { GroupEvent, LedgerEvent } from "@/conversations/domain/message";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpenseReadHealth } from "@/ledger/domain/expense-record";
import type { UserProfile } from "@/people/domain/person";
import type { CachedGroupLedger } from "./ledger-cache";

export const RECENT_EXPENSES = 20;
const RECENT_SETTLEMENTS = 50;

export type GroupProjection = { snapshot: GroupSnapshot; health: Record<string, ExpenseReadHealth> };

export function ledgerProfiles(meta: Omit<OpenedGroupMetadata, "lastMessage">): Map<string, UserProfile> {
  const profiles = new Map(meta.formerMembers.map((profile) => [profile.id, profile]));
  for (const member of meta.members) profiles.set(member.userId, member.user);
  return profiles;
}

/**
 * The store snapshot of an accepted member's ledger: money and rows from
 * `shown`, structure from metadata, and the same bounded newest expenses and
 * confirmed settlements the server snapshot carries. Recorded versions come
 * from the confirmed `ledger` alone, so a staged head is never recorded as read.
 */
export function projectGroup(input: {
  meta: OpenedGroupMetadata;
  ledger: CachedGroupLedger;
  shown: GroupLedgerState;
  contents: ContentVersions;
  viewerId: string;
  moneyConfirmed: boolean;
}): GroupProjection {
  const { meta, contents, viewerId, moneyConfirmed, shown: state } = input;
  const { state: confirmed } = input.ledger;
  const recentExpenses = expenseSummariesOf({ state, contents, viewerId }).slice(0, RECENT_EXPENSES);
  const health: Record<string, ExpenseReadHealth> = {};
  for (const { id } of recentExpenses) {
    const expenseHealth = expenseHealthOf({ state, contents, expenseId: id, chainValid: null });
    const lastRecordedVersionNo = confirmed.expenses.get(id)?.lastVersionNo;
    if (expenseHealth !== null && lastRecordedVersionNo !== undefined) {
      health[id] = { ...expenseHealth, lastRecordedVersionNo };
    }
  }
  let expenseCount = 0;
  for (const entry of state.expenses.values()) {
    if (entry.current?.lifecycle === "active" && !entry.unsupported) expenseCount += 1;
  }
  const money = {
    balances: balancesOf(state),
    guests: guestsOf(state),
    formerGuests: formerGuestsOf(state),
    settlements: settlementsOf(state).filter(({ status }) => status === "confirmed").slice(0, RECENT_SETTLEMENTS),
    recentExpenses,
    expenseCount,
    pairwiseEdges: pairwiseEdgesOf(state),
    spending: meta.group.kind === "dm" ? null : groupSpendingOf(state, ledgerProfiles(meta)),
  };
  return { snapshot: groupSnapshotOf({ meta, money, viewerId, moneyConfirmed }), health };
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
  const { fromKind, fromId, toUserId, amountCents } = settlement;
  let subjectUserId: string | null = null;
  if (fromKind === "user") subjectUserId = event.actorId === fromId ? toUserId : fromId;
  return {
    ...untitled,
    subjectUserId,
    payload: { amountCents, fromKind, fromId, toUserId },
  };
}
