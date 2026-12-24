import type { DraftHeader, DraftItem, DraftItemSplit, Guest } from "@/expenses/domain/expense-draft";
import { isItemAssigned } from "@/expenses/domain/item-division";
import type { GroupSnapshot } from "@/groups/domain/group";
import { memberOf } from "@/groups/domain/membership";
import { namesInLine } from "@/people/domain/display-name";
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

export function newcomers<Someone extends { id: string }>(
  people: readonly Someone[],
  expense: DraftHeader | null,
  isEditing: boolean,
): readonly Someone[] {
  if (!isEditing) return people;
  const recorded = expense?.recordedUserIds;
  return recorded ? people.filter(({ id }) => !recorded.includes(id)) : [];
}

/** Says who will be invited when the bill has people who are not in its group yet. */
export function inviteNote(
  group: GroupSnapshot | null,
  others: readonly Person[],
  labels: ReadonlyMap<string, string>,
): string | null {
  if (group === null) return null;
  const names = others
    .filter(({ id }) => memberOf(group.members, id) === undefined)
    .map(({ id, name }) => labels.get(id) ?? name);
  if (names.length === 0) return null;
  return `${namesInLine(names)} ${names.length > 1 ? "vão" : "vai"} receber um convite pro grupo.`;
}

/** Says who gets a link after the bill is saved: people with no account see their part through it. */
export function guestLinkNote(
  guests: readonly Pick<Guest, "id" | "name">[],
  labels: ReadonlyMap<string, string>,
): string | null {
  if (guests.length === 0) return null;
  const names = namesInLine(guests.map(({ id, name }) => labels.get(id) ?? name));
  return `Depois de salvar, é só mandar o link pra ${names}.`;
}

/** How many items have nobody, or somebody who already left the bill. */
export function unassignedItemCount(
  items: readonly DraftItem[],
  splits: readonly DraftItemSplit[],
  peopleIds: ReadonlySet<string>,
): number {
  return items.filter((item) => !isItemAssigned(item, splits, peopleIds)).length;
}
