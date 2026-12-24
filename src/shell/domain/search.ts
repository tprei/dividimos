import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpenseSummary } from "@/ledger/domain/expense-record";
import { isValidHandle } from "@/people/domain/handle";
import type { Person } from "@/people/domain/person";

type Groups = Record<string, GroupSnapshot>;

/** The handle being typed, once it is long enough to look up. People are only ever found by exact handle. */
export function handleToLookUp(query: string): string | null {
  const handle = query.startsWith("@") ? query.slice(1) : query;
  const isHandle = (query.startsWith("@") && handle.length >= 3) || isValidHandle(query);
  return isHandle ? handle : null;
}

export function matchGroups(groups: Groups, groupOrder: readonly string[], query: string) {
  return groupOrder
    .map((id) => groups[id])
    .filter((snapshot): snapshot is GroupSnapshot => Boolean(snapshot))
    .filter(({ group }) => group.kind === "group" && group.name.toLowerCase().includes(query))
    .map(({ group, members }) => ({ id: group.id, name: group.name, memberCount: members.length }));
}

/** People from the viewer's own groups, plus the one found by handle. */
export function matchPeople(groups: Groups, meId: string | null, query: string, found: Person | null): Person[] {
  if (!query) return [];
  const seen = new Set<string>(meId === null ? [] : [meId]);
  const people: Person[] = [];
  for (const { members } of Object.values(groups)) {
    for (const { user, userId } of members) {
      if (seen.has(userId)) continue;
      seen.add(userId);
      if (user.name.toLowerCase().includes(query) || user.handle.toLowerCase().includes(query)) people.push(user);
    }
  }
  if (found && found.id !== meId && !people.some((person) => person.id === found.id)) people.push(found);
  return people;
}

export function matchExpenses(expenses: Record<string, ExpenseSummary>, groups: Groups, query: string) {
  if (!query) return [];
  return Object.values(expenses)
    .filter(
      ({ title, merchantName }) =>
        title.toLowerCase().includes(query) || (merchantName?.toLowerCase().includes(query) ?? false),
    )
    .map(({ id, title, merchantName, totalCents, groupId }) => ({
      id,
      title,
      merchantName,
      totalCents,
      groupName: groups[groupId]?.group.name ?? "",
    }));
}
