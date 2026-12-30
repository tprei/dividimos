"use client";

import { useMemo } from "react";
import { addGuestToBill, addPersonToBill, leaveGroup, takeBillToGroup } from "@/expenses/application/bill-company";
import { useDraftStore } from "@/expenses/application/draft-store";
import { billPeople } from "@/expenses/domain/bill-people";
import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import { rankKnownPeople } from "@/groups/application/known-people";
import type { GroupSnapshot } from "@/groups/domain/group";
import { claimerOf, memberOf } from "@/groups/domain/membership";
import { displayNames } from "@/people/domain/display-name";
import type { Me, Person } from "@/people/domain/person";
import { useAppStore } from "@/store/app-store";

const TILES_AT_FIRST = 11;

export interface WithWhomInput {
  me: Me;
  billGroup: GroupSnapshot | null;
  /** People changed all at once, so who pays and how it divides start over. */
  onRestartDivision: () => void;
  /** "Com quem" was answered with one tap. */
  onAnswered: () => void;
}

/** Who can be picked, who already is, and what each tap does to the draft. */
export function useWithWhom({ me, billGroup, onRestartDivision, onAnswered }: WithWhomInput) {
  const itemized = useDraftStore((state) => state.expense?.expenseType === "itemized");
  const participants = useDraftStore((state) => state.participants);
  const guests = useDraftStore((state) => state.guests);
  const groupPick = useDraftStore((state) => state.groupPick);
  const createGroupName = useDraftStore((state) => state.createGroupName);
  const groups = useAppStore((state) => state.groups);
  const groupOrder = useAppStore((state) => state.groupOrder);
  const blockedUsers = useAppStore((state) => state.blockedUsers);
  const known = useMemo(
    () => rankKnownPeople(groups, groupOrder, me.id, blockedUsers),
    [groups, groupOrder, me.id, blockedUsers],
  );

  const group = billGroup?.group.kind === "group" ? billGroup : null;
  const members = group?.members;
  // Everyone in the group comes with it, so only who was added on top is a choice of its own.
  const picked = participants.filter(
    (person) => person.id !== me.id && (itemized || memberOf(members, person.id)?.status !== "accepted"),
  );
  const pickedIds = new Set([...picked, ...guests].map((person) => person.id));
  const invited = members?.filter((member) => member.status === "invited").map((member) => member.user) ?? [];
  const tiles = tilePeople(known, invited, picked, pickedIds);
  const candidates = billPeople(tiles, guests, billGroup);
  const labels = displayNames(candidates, { style: "short", viewerId: me.id });
  const people: SplitPerson[] = candidates.map(({ id, name, avatarUrl, isGuest }) => ({
    id,
    name,
    avatarUrl,
    isGuest,
    label: labels.get(id) ?? name,
  }));

  const leave = () => {
    leaveGroup(me);
    if (billGroup?.group.kind !== "dm") onRestartDivision();
  };

  return {
    people,
    pickedIds,
    knowsNobody: known.length === 0,
    newGroupName: groupPick === "create" ? createGroupName : null,
    pickGroup(groupId: string) {
      if (groupId !== group?.group.id) {
        takeBillToGroup(groupId, me);
        onRestartDivision();
      }
      onAnswered();
    },
    nameNewGroup(name: string | null) {
      const draft = useDraftStore.getState();
      if (name === null) {
        draft.setGroupSelection(null);
        draft.setCreateGroupName("");
        return;
      }
      if (draft.expense?.groupId) leave();
      if (draft.groupPick !== "create") draft.setGroupSelection("create");
      draft.setCreateGroupName(name);
    },
    togglePerson(id: string) {
      const draft = useDraftStore.getState();
      if (guests.some((guest) => guest.id === id)) {
        draft.removeGuest(id);
        return;
      }
      const staysInGroup =
        group !== null &&
        (pickedIds.has(id) ||
          invited.some((person) => person.id === id) ||
          (itemized && memberOf(members, id) !== undefined));
      if (draft.expense?.groupId && !staysInGroup) leave();
      if (pickedIds.has(id)) {
        draft.removeParticipant(id);
        return;
      }
      const person = tiles.find((candidate) => candidate.id === id);
      if (person) addPersonToBill(person);
    },
    addPerson(person: Person) {
      const claimed = participants.some(({ id }) => id === person.id)
        ? undefined
        : guests.find((guest) => claimerOf(billGroup, guest.id)?.id === person.id);
      if (claimed === undefined) {
        addPersonToBill(person);
        return;
      }
      const draft = useDraftStore.getState();
      if (!itemized && !draft.billSplits.some(({ userId }) => userId === claimed.id)) {
        draft.removeGuest(claimed.id);
        addPersonToBill(person);
        return;
      }
      draft.replaceGuest(claimed.id, person);
      onRestartDivision();
    },
    addGuest: (name: string) => addGuestToBill(name),
  };
}

/** Known people in their usual place, with who is picked never left out. */
function tilePeople(
  known: readonly Person[],
  invited: readonly Person[],
  picked: readonly Person[],
  pickedIds: ReadonlySet<string>,
): Person[] {
  const knownIds = new Set(known.map((person) => person.id));
  const first = new Map(
    [...invited, ...picked].filter(({ id }) => !knownIds.has(id)).map((person) => [person.id, person]),
  );
  const room = Math.max(0, TILES_AT_FIRST - first.size);
  return [...first.values(), ...known.filter((person, index) => index < room || pickedIds.has(person.id))];
}
