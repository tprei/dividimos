"use client";

import { useMemo } from "react";
import { billPeople, type BillPerson } from "@/expenses/domain/bill-people";
import { isDirectPair } from "@/expenses/domain/draft-group";
import type { Guest } from "@/expenses/domain/expense-draft";
import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import { displayNames } from "@/people/domain/display-name";
import type { Person } from "@/people/domain/person";

/** People as their tiles show them, each with a short name that sets them apart from the others. */
export function splitPeopleOf(people: readonly BillPerson[], meId: string): SplitPerson[] {
  const labels = displayNames(people, { style: "short", viewerId: meId });
  return people.map(({ id, name, avatarUrl, isGuest }) => ({
    id,
    label: labels.get(id) ?? name,
    name,
    avatarUrl,
    isGuest,
  }));
}

/** Everyone in the bill, with the names the wizard shows for them. */
export function useBillPeople(meId: string, participants: Person[], guests: Guest[]) {
  const people = useMemo(() => billPeople(participants, guests), [guests, participants]);
  const peopleIds = useMemo(() => people.map((person) => person.id), [people]);
  const participantIds = useMemo(() => participants.map((participant) => participant.id), [participants]);
  const splitPeople = splitPeopleOf(people, meId);
  const labels = new Map(splitPeople.map(({ id, label }) => [id, label]));
  const others = participants.filter((participant) => participant.id !== meId);
  return {
    peopleIds,
    participantIds,
    labels,
    splitPeople,
    others,
    hasGuests: guests.length > 0,
    /** Just the two of us, so the bill goes to our conversation. */
    isPair: isDirectPair({
      otherUserIds: others.map((participant) => participant.id),
      hasGuests: guests.length > 0,
    }),
  };
}
