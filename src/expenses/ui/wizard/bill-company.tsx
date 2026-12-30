"use client";

import type { ReactNode } from "react";
import type { Guest } from "@/expenses/domain/expense-draft";
import { isNewGuest } from "@/expenses/domain/group-guest";
import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import type { BillForm } from "@/expenses/ui/wizard/use-bill-form";
import type { GroupSnapshot } from "@/groups/domain/group";
import { memberOf } from "@/groups/domain/membership";
import { GroupAvatar } from "@/groups/ui/profile/group-avatar";
import { namesInLine } from "@/people/domain/display-name";
import { AvatarStack } from "@/people/ui/avatar-stack";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import { Skeleton } from "@/shared/ui/skeleton";

/** Who the bill is with, ready to be told on one line. */
export interface BillCompany {
  /** The existing group it goes to. A conversation of two is not one. */
  group: GroupSnapshot | null;
  face: ReactNode;
  value: string;
  note: ReactNode;
  action: "Trocar" | "Escolher";
  /** For "Continuar com …". Null while nobody is in. */
  answer: string | null;
}

type CompanyForm = Pick<BillForm, "store" | "people" | "itemized" | "consumption" | "payers" | "awaitsGuests">;

export function billCompany(form: CompanyForm, meId: string, billGroup: GroupSnapshot | null): BillCompany {
  const { store, people } = form;
  const others = people.splitPeople.filter((person) => person.id !== meId);
  if (billGroup?.group.kind === "group") {
    const company = groupCompany(billGroup, others, { guests: store.guests, count: peopleCount(form) });
    return form.awaitsGuests ? { ...company, note: <Skeleton className="h-5 w-20" /> } : company;
  }
  if (others.length === 0) {
    return { group: null, face: null, value: "Ninguém ainda", note: null, action: "Escolher", answer: null };
  }
  const names = namesInLine(others.map((person) => person.label));
  const makesGroup = billGroup === null && (store.groupPick === "create" || !people.isPair);
  const groupName = store.groupPick === "create" ? store.createGroupName.trim() : "";
  const newGroupNote = groupName ? `grupo novo com ${names}` : "grupo novo";
  return {
    group: null,
    face: others.length === 1 ? <PersonFace person={others[0]} /> : <AvatarStack people={others} size="sm" max={2} />,
    value: groupName || names,
    note: makesGroup ? newGroupNote : null,
    action: "Trocar",
    answer: names,
  };
}

/** A bill by items counts everyone brought to it, and one with a single total only who consumes or pays. */
function peopleCount({ itemized, people, consumption, payers }: CompanyForm): string {
  const takingPart = new Set([...consumption.draft.included, ...payers.draft.included]);
  const count = itemized ? people.peopleIds.length : takingPart.size;
  return count === 1 ? "1 pessoa" : `${count} pessoas`;
}

function groupCompany(snapshot: GroupSnapshot, others: SplitPerson[], { guests, count }: {
  guests: readonly Guest[];
  count: string;
}): BillCompany {
  const { group, members, overview } = snapshot;
  const ofGroup = ({ id }: SplitPerson) =>
    memberOf(members, id) !== undefined || guests.some((guest) => guest.id === id && !isNewGuest(guest));
  const extras = others.filter((person) => !ofGroup(person));
  const extraNames = namesInLine(extras.map((person) => person.label));
  return {
    group: snapshot,
    face: <GroupAvatar name={group.name} avatar={overview?.avatar} groupId={group.id} size="sm" />,
    value: group.name,
    note: extras.length > 0 ? `${count}, com ${extraNames}` : count,
    action: "Trocar",
    answer: extras.length > 0 ? `${group.name}, mais ${extraNames}` : group.name,
  };
}

function PersonFace({ person }: { person: SplitPerson }) {
  if (person.isGuest) return <GuestAvatar id={person.id} name={person.name} size="sm" />;
  return <UserAvatar id={person.id} name={person.name} avatarUrl={person.avatarUrl} size="sm" />;
}
