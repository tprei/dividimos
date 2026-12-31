import { editRefusalOf, type EditRefusal } from "@/ledger/domain/fact-rules";
import { type GroupLedgerState, type CachedGroupLedger } from "@/ledger/domain/fold";
import { balancesOf, expenseBalancesOf, pairwiseEdgesOf } from "@/ledger/domain/group-balances";
import {
  expenseHealthOf,
  expenseSummariesOf,
  formerGuestsOf,
  groupSpendingOf,
  guestsOf,
  lastBillPeopleOf,
  paymentsOf,
  settlementsOf,
  type ContentVersions,
} from "@/ledger/domain/ledger-views";
import { groupSnapshotOf, type OpenedGroupMetadata } from "@/groups/domain/group-snapshot";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpenseReadHealth } from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";

export const RECENT_EXPENSES = 20;
const RECENT_SETTLEMENTS = 50;

export type GroupProjection = { snapshot: GroupSnapshot; health: Record<string, ExpenseReadHealth> };

export function ledgerProfiles(meta: Omit<OpenedGroupMetadata, "lastMessage">): Map<string, Person> {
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
  const expenseVersions: Record<string, number> = {};
  const editRefusals: Record<string, EditRefusal> = {};
  for (const [expenseId, entry] of state.expenses) {
    if (entry.current?.lifecycle !== "active") continue;
    expenseVersions[expenseId] = entry.current.versionNo;
    if (!entry.unsupported) expenseCount += 1;
    const refusal = editRefusalOf(state, entry, viewerId);
    if (refusal !== null) editRefusals[expenseId] = refusal;
  }
  const settlements = settlementsOf(state);
  const money = {
    balances: balancesOf(state),
    guests: guestsOf(state),
    lastBillPeople: lastBillPeopleOf(state),
    formerGuests: formerGuestsOf(state),
    settlements: settlements.filter(({ status }) => status === "confirmed").slice(0, RECENT_SETTLEMENTS),
    voidedSettlementIds: settlements.flatMap(({ id, status }) => (status === "voided" ? [id] : [])),
    payments: paymentsOf(state),
    undoingPayments:
      state === confirmed ? [] : paymentsOf(confirmed).filter(({ id }) => state.settlements.get(id)?.voided),
    expenseVersions,
    expenseBalances: expenseBalancesOf(state),
    editRefusals,
    recentExpenses,
    expenseCount,
    pairwiseEdges: pairwiseEdgesOf(state),
    spending: meta.group.kind === "dm" ? null : groupSpendingOf(state, ledgerProfiles(meta)),
  };
  return { snapshot: groupSnapshotOf({ meta, money, viewerId, moneyConfirmed }), health };
}
