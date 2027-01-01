"use client";

import type { BillRoster } from "@/expenses/ui/wizard/bill-roster";
import type { BillForm } from "@/expenses/ui/wizard/use-bill-form";
import { PersonTile, PersonTileGrid } from "@/people/ui/person-tile";
import { formatBRL } from "@/shared/kernel/cents";

export interface ItemParticipantsProps {
  shareOf: BillForm["shareOf"];
  meId: string;
  roster: BillRoster;
}

export function ItemParticipants({ shareOf, meId, roster }: ItemParticipantsProps) {
  const tiles = roster.people
    .filter(({ id }) => id !== meId)
    .map((person) => {
      const selected = roster.includedIds.includes(person.id);
      return { ...person, selected, detail: selected ? formatBRL(shareOf(person.id)) : "" };
    });

  return (
    <PersonTileGrid label="Quem participou" size="sm" words={tiles.flatMap(({ label, detail }) => [label, detail])}>
      {tiles.map((person) => (
        <PersonTile
          key={person.id}
          {...person}
          invited={false}
          size="sm"
          fadesOut
          onPress={() => roster.toggle(person.id)}
        />
      ))}
    </PersonTileGrid>
  );
}
