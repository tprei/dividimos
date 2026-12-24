"use client";

import { useMemo } from "react";
import { billPeople } from "@/expenses/domain/bill-people";
import { isDirectPair } from "@/expenses/domain/draft-group";
import type { Guest } from "@/expenses/domain/expense-draft";
import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import { defaultGroupName, displayNames } from "@/people/domain/display-name";
import type { Person } from "@/people/domain/person";

/** Everyone in the bill, with the names the wizard shows for them. */
export function useBillPeople(meId: string, participants: Person[], guests: Guest[]) {
  const people = useMemo(() => billPeople(participants, guests), [guests, participants]);
  const peopleIds = useMemo(() => people.map((person) => person.id), [people]);
  const participantIds = useMemo(() => participants.map((participant) => participant.id), [participants]);
  const labels = displayNames(people, { style: "short", viewerId: meId });
  const splitPeople: SplitPerson[] = people.map(({ id, name, avatarUrl, isGuest }) => ({
    id,
    label: labels.get(id) ?? name,
    name,
    avatarUrl,
    isGuest,
  }));
  const others = participants.filter((participant) => participant.id !== meId);
  const otherUserIds = others.map((participant) => participant.id);
  const hasGuests = guests.length > 0;
  const defaultGroupLabel = defaultGroupName(people.map((person) => person.name));
  return {
    peopleIds,
    participantIds,
    labels,
    splitPeople,
    others,
    otherUserIds,
    hasGuests,
    dmEligible: isDirectPair({ otherUserIds, hasGuests }),
    defaultGroupLabel,
    // Before other people exist the default would just be the user's own name,
    // which is not what the group will be called once the bill is submitted.
    createGroupFallback: people.length > 1 ? defaultGroupLabel : "",
  };
}
