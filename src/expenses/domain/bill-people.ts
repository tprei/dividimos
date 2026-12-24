import type { DraftItem, DraftItemSplit, Guest } from "@/expenses/domain/expense-draft";
import { assignedDivisionForItem } from "@/expenses/domain/item-division";
import type { GroupSnapshot } from "@/groups/domain/group";
import { memberOf } from "@/groups/domain/membership";
import type { Person } from "@/people/domain/person";

export type BillPerson = {
  id: string;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
  isGuest: boolean;
};

export function billPeople(participants: readonly Person[], guests: readonly Guest[]): BillPerson[] {
  return [
    ...participants.map(({ id, name, handle, avatarUrl }) => ({
      id,
      name,
      handle,
      avatarUrl: avatarUrl ?? null,
      isGuest: false,
    })),
    ...guests.map(({ id, name }) => ({ id, name, handle: null, avatarUrl: null, isGuest: true })),
  ];
}

/** Says who will be invited when the bill has people who are not in its group yet. */
export function inviteNote(
  group: GroupSnapshot | null,
  others: readonly Person[],
  labels: ReadonlyMap<string, string>,
): string | null {
  if (group === null) return null;
  const names = others.filter(({ id }) => memberOf(group.members, id) === undefined).map(({ id }) => labels.get(id));
  if (names.length === 0) return null;
  return `${names.join(", ")} ${names.length > 1 ? "serão convidados" : "será convidado"} ao grupo.`;
}

/** Null when every item has someone, otherwise the cents nobody took yet. */
export function unassignedItemCents(
  items: readonly DraftItem[],
  splits: DraftItemSplit[],
  peopleIds: ReadonlySet<string>,
): number | null {
  let pending = false;
  let missingCents = 0;
  for (const item of items) {
    const division = assignedDivisionForItem(item, splits, peopleIds);
    if (!division) pending = true;
    missingCents += item.totalPriceCents - (division?.shares.reduce((sum, share) => sum + share.cents, 0) ?? 0);
  }
  return pending ? Math.max(0, missingCents) : null;
}
