"use client";

import { useMemo } from "react";
import { billPeople } from "@/expenses/domain/bill-people";
import { isDirectPair } from "@/expenses/domain/draft-group";
import type { Guest } from "@/expenses/domain/expense-draft";
import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import type { GroupSnapshot } from "@/groups/domain/group";
import { displayNames } from "@/people/domain/display-name";
import type { Person } from "@/people/domain/person";

/** Everyone in the bill, with the names the wizard shows for them. */
export function useBillPeople(meId: string, participants: Person[], guests: Guest[], group: GroupSnapshot | null) {
  const people = useMemo(() => billPeople(participants, guests, group), [group, guests, participants]);
  const peopleIds = useMemo(() => people.map((person) => person.id), [people]);
  const participantIds = useMemo(() => participants.map((participant) => participant.id), [participants]);
  const mineIds = people.filter((person) => person.accountId === meId).map((person) => person.id);
  const labels = new Map([
    ...displayNames(
      people.filter((person) => person.accountId !== meId),
      { style: "short" },
    ),
    ...mineIds.map((id): [string, string] => [id, "Você"]),
  ]);
  const splitPeople: SplitPerson[] = people.map(({ id, name, avatarUrl, isGuest }) => ({
    id,
    label: labels.get(id) ?? name,
    name,
    avatarUrl,
    isGuest,
  }));
  const others = participants.filter((participant) => participant.id !== meId);
  return {
    peopleIds,
    participantIds,
    mineIds,
    labels,
    splitPeople,
    others,
    hasGuests: people.some((person) => person.isGuest),
    /** Just the two of us, so the bill goes to our conversation. */
    isPair: isDirectPair({
      otherUserIds: others.map((participant) => participant.id),
      hasGuests: guests.length > 0,
    }),
  };
}
