import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import { isValidHandle } from "@/people/domain/handle";
import type { Person } from "@/people/domain/person";
import { foldForSearch } from "@/people/domain/person-search";

type Groups = Record<string, GroupSnapshot>;

const RECENT_GROUPS = 5;

/** The handle being typed, once it is long enough to look up. People are only ever found by exact handle. */
export function handleToLookUp(query: string): string | null {
  const handle = query.startsWith("@") ? query.slice(1) : query;
  const isHandle = (query.startsWith("@") && handle.length >= 3) || isValidHandle(query);
  return isHandle ? handle : null;
}

export function matchGroups(groups: Groups, groupOrder: readonly string[], foldedQuery: string) {
  return groupOrder
    .map((id) => groups[id])
    .filter((snapshot): snapshot is GroupSnapshot => Boolean(snapshot))
    .filter(({ group }) => group.kind === "group" && foldForSearch(group.name).includes(foldedQuery))
    .slice(0, foldedQuery ? undefined : RECENT_GROUPS);
}

/** People from the viewer's own groups, plus the one found by handle. */
export function matchPeople(groups: Groups, meId: string | null, foldedQuery: string, found: Person | null): Person[] {
  if (!foldedQuery) return [];
  const seen = new Set<string>(meId === null ? [] : [meId]);
  const people: Person[] = [];
  for (const { members } of Object.values(groups)) {
    for (const { user, userId } of members) {
      if (seen.has(userId)) continue;
      seen.add(userId);
      if (foldForSearch(user.name).includes(foldedQuery) || user.handle.toLowerCase().includes(foldedQuery)) {
        people.push(user);
      }
    }
  }
  if (found && found.id !== meId && !people.some((person) => person.id === found.id)) people.push(found);
  return people;
}

export function expenseMatches(
  { title, merchantName }: Pick<ExpenseSummary, "title" | "merchantName">,
  foldedQuery: string,
): boolean {
  return (
    foldForSearch(title).includes(foldedQuery) ||
    (merchantName !== null && foldForSearch(merchantName).includes(foldedQuery))
  );
}

export function matchExpenses(expenses: Record<string, ExpenseSummary>, foldedQuery: string) {
  if (!foldedQuery) return [];
  return Object.values(expenses)
    .filter((expense) => expenseMatches(expense, foldedQuery))
    .sort((a, b) => b.occurredOn.localeCompare(a.occurredOn));
}
