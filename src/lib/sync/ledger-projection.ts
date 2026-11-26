import { balancesOf, pairwiseEdgesOf } from "@/lib/ledger/facts/fold";
import {
  expenseHealthOf,
  expenseSummariesOf,
  groupSpendingOf,
  guestsOf,
  settlementsOf,
  type ContentVersions,
} from "@/lib/ledger/facts/projection";
import { groupSnapshotOf } from "@/stores/app-store-merge";
import type { ExpenseReadHealth, GroupLedgerMetadata, GroupSnapshot, UserProfile } from "@/types/ledger";
import type { CachedGroupLedger } from "./ledger-cache";

export const RECENT_EXPENSES = 20;
const RECENT_SETTLEMENTS = 50;

export type GroupProjection = { snapshot: GroupSnapshot; health: Record<string, ExpenseReadHealth> };

function ledgerProfiles(meta: GroupLedgerMetadata): Map<string, UserProfile> {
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
