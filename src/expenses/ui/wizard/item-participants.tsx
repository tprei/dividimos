"use client";

import { billPeople } from "@/expenses/domain/bill-people";
import type { BillForm } from "@/expenses/ui/wizard/use-bill-form";
import type { GroupSnapshot } from "@/groups/domain/group";
import { memberOf } from "@/groups/domain/membership";
import { displayNames } from "@/people/domain/display-name";
import { PersonTile, PersonTileGrid } from "@/people/ui/person-tile";
import { formatBRL } from "@/shared/kernel/cents";

export interface ItemParticipantsProps {
  form: Pick<BillForm, "store" | "shareOf">;
  meId: string;
  group: GroupSnapshot;
}

export function ItemParticipants({ form, meId, group }: ItemParticipantsProps) {
  const { store, shareOf } = form;
  const inBill = new Set([...store.participants, ...store.guests].map((person) => person.id));
  const candidates = billPeople(
    [
      ...group.members.map((member) => member.user),
      ...store.participants.filter((person) => memberOf(group.members, person.id) === undefined),
    ],
    store.guests,
  ).filter((person) => person.id !== meId);
  const labels = displayNames(candidates, { style: "short", viewerId: meId });
  const tiles = candidates.map((person) => ({
    ...person,
    label: labels.get(person.id) ?? person.name,
    selected: inBill.has(person.id),
    detail: inBill.has(person.id) ? formatBRL(shareOf(person.id)) : "fora",
  }));

  const toggle = (id: string, isGuest: boolean) => {
    if (isGuest) {
      store.removeGuest(id);
      return;
    }
    if (inBill.has(id)) {
      store.removeParticipant(id);
      return;
    }
    const member = memberOf(group.members, id);
    if (member) store.addParticipant(member.user);
  };

  return (
    <PersonTileGrid label="Quem participou" size="sm" words={tiles.flatMap(({ label, detail }) => [label, detail])}>
      {tiles.map(({ isGuest, ...person }) => (
        <PersonTile
          key={person.id}
          {...person}
          isGuest={isGuest}
          size="sm"
          fadesOut
          onPress={() => toggle(person.id, isGuest)}
        />
      ))}
    </PersonTileGrid>
  );
}
