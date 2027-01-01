import { billPeople } from "@/expenses/domain/bill-people";
import { fromGroup } from "@/expenses/domain/group-guest";
import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import type { BillForm } from "@/expenses/ui/wizard/use-bill-form";
import type { GroupSnapshot } from "@/groups/domain/group";
import { memberOf } from "@/groups/domain/membership";
import { displayNames } from "@/people/domain/display-name";

export interface RosterPerson extends SplitPerson {
  invited: boolean;
}

/** Everybody the bill can be divided among, and who already is. */
export interface BillRoster {
  people: readonly RosterPerson[];
  includedIds: readonly string[];
  toggle: (id: string) => void;
  /** Puts somebody of the bill or of its group in the division. Tells whether it knows them. */
  bringIn: (id: string) => boolean;
  /** Null while nobody is out. */
  includeAll: (() => void) | null;
}

interface RosterInput {
  form: Pick<BillForm, "store" | "people" | "itemized" | "consumption">;
  meId: string;
  /** The existing group the bill goes to. */
  group: GroupSnapshot | null;
  isEditing: boolean;
}

/** A person of the group who is not in the draft shows as out, so nobody is missing without a word. */
export function billRoster({ form, meId, group, isEditing }: RosterInput): BillRoster {
  const { store, people, itemized, consumption } = form;
  const inDraft = new Set(people.peopleIds);
  const members = group?.members.map(({ user }) => user) ?? [];
  const groupGuests = group?.guests.map(fromGroup) ?? [];
  const memberIds = new Set(members.map(({ id }) => id));
  const groupGuestIds = new Set(groupGuests.map(({ id }) => id));
  const showsWholeGroup = itemized || !isEditing;
  const candidates = billPeople(
    [...members, ...store.participants.filter(({ id }) => !memberIds.has(id))],
    [...groupGuests, ...store.guests.filter(({ id }) => !groupGuestIds.has(id))],
  ).filter(({ id }) => showsWholeGroup || inDraft.has(id));
  const labels = displayNames(candidates, { style: "short", viewerId: meId });
  const includedIds = itemized ? people.peopleIds : consumption.draft.included;

  const bring = (id: string): boolean => {
    const member = memberOf(group?.members, id);
    const guest = groupGuests.find((known) => known.id === id);
    if (member) store.addParticipant(member.user);
    else if (guest) store.addGroupGuest(guest);
    return member !== undefined || guest !== undefined;
  };
  const leaveOut = (id: string) => {
    if (!itemized) consumption.toggle(id);
    else if (store.guests.some((guest) => guest.id === id)) store.removeGuest(id);
    else store.removeParticipant(id);
  };
  const bringIn = (id: string): boolean => {
    if (includedIds.includes(id)) return true;
    if (!inDraft.has(id)) return bring(id);
    consumption.toggle(id);
    return true;
  };
  const outside = candidates.filter(({ id }) => !includedIds.includes(id));

  return {
    people: candidates
      .toSorted((a, b) => Number(b.id === meId) - Number(a.id === meId))
      .map(({ id, name, avatarUrl, isGuest }) => ({
        id,
        name,
        avatarUrl,
        isGuest,
        label: labels.get(id) ?? name,
        invited: memberOf(group?.members, id)?.status === "invited",
      })),
    includedIds,
    toggle: (id) => {
      if (includedIds.includes(id)) leaveOut(id);
      else bringIn(id);
    },
    bringIn,
    includeAll:
      outside.length === 0
        ? null
        : () => {
            for (const { id } of outside) if (!inDraft.has(id)) bring(id);
            if (!itemized) consumption.includeAll();
          },
  };
}
