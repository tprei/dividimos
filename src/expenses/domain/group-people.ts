import { equalBillSplits } from "@/expenses/domain/edit-bill-split";
import { withGroupSelection, type DraftChange, type ExpenseDraft, type Guest } from "@/expenses/domain/expense-draft";
import { fromGroup, isNewGuest, tellGuestsApart } from "@/expenses/domain/group-guest";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { Person } from "@/people/domain/person";

export interface BillPeople {
  participants: Person[];
  guests?: Guest[];
  /** Who the bill is divided among, everyone when absent. The others stay on hand, out of it. */
  includedIds?: string[];
  /** The group's bills were not read yet, so nobody knows its guests or who was on the last one. */
  awaitsGroupGuests?: boolean;
}

/** Where the read of the guests a bill waits for stands. It can only be saved once they are known or given up on. */
export type AwaitedGuests = "reading" | "failed";

type PeopleInGroup = Pick<GroupSnapshot, "members" | "guests" | "lastBillPeople">;

/** Everyone in the group, starting with the people of its last bill, or with all of them on the first one. */
export function peopleOfGroup(group: PeopleInGroup, me: Person): Required<Omit<BillPeople, "awaitsGroupGuests">> {
  const participants = [me, ...group.members.filter(({ userId }) => userId !== me.id).map(({ user }) => user)];
  const guests = group.guests.map(fromGroup);
  const others = stillHereFromLastBill(group, me.id);
  const everyone = [...participants, ...guests].map(({ id }) => id);
  return { participants, guests, includedIds: others.length > 0 ? [me.id, ...others] : everyone };
}

function stillHereFromLastBill({ members, guests, lastBillPeople }: PeopleInGroup, meId: string): string[] {
  const lastTime = new Set(lastBillPeople);
  const others = [...members.map(({ userId }) => userId), ...guests.map(({ id }) => id)];
  return others.filter((id) => id !== meId && lastTime.has(id));
}

/**
 * Moves the bill to other people. The guests of the group it leaves stay with that group, and a guest typed on this
 * bill comes along as somebody new. They get a number when the new group has a guest with that name.
 */
export function withPeople(draft: ExpenseDraft, groupSelection: string | null, people: BillPeople): DraftChange {
  const known = people.guests ?? [];
  const typed = draft.guests.filter((guest) => isNewGuest(guest) && !known.some(({ id }) => id === guest.id));
  const guests = tellGuestsApart([...known, ...typed], []);
  const everyone = [...people.participants, ...guests].map(({ id }) => id);
  const included = new Set(people.includedIds ? [...people.includedIds, ...typed.map(({ id }) => id)] : everyone);
  const isItemized = draft.expense?.expenseType === "itemized";
  const isPartial = !isItemized && everyone.some((id) => !included.has(id));
  return {
    ...withGroupSelection(draft, groupSelection),
    awaitsGroupGuests: people.awaitsGroupGuests ?? false,
    participants: isItemized ? people.participants.filter(({ id }) => included.has(id)) : people.participants,
    guests: isItemized ? guests.filter(({ id }) => included.has(id)) : guests,
    splits: [],
    billSplits: isPartial
      ? equalBillSplits(
          draft.totalAmountInput,
          everyone.filter((id) => included.has(id)),
        )
      : [],
    payers: groupSelection !== null && groupSelection === draft.expense?.groupId ? draft.payers : [],
  };
}
