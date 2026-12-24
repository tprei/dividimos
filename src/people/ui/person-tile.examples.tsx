import { useState } from "react";
import { AddPersonTile, PersonTile, PersonTileGrid } from "@/people/ui/person-tile";
import type { ExampleSet } from "@/shared/ui/example";

const PEOPLE = [
  { id: "ana", name: "Ana Souza", label: "Ana", isGuest: false },
  { id: "caio", name: "Caio Ribeiro", label: "Caio", isGuest: false },
  { id: "maximiliano", name: "Maximiliano Fontoura", label: "Maximiliano", isGuest: false },
  { id: "joao-1", name: "João Silva", label: "João S.", isGuest: false },
  { id: "guest-mari", name: "Mari", label: "Mari", isGuest: true },
];

function PickPeople() {
  const [picked, setPicked] = useState(["caio"]);
  return (
    <PersonTileGrid label="Pessoas" words={[...PEOPLE.map((person) => person.label), "pessoa"]}>
      {PEOPLE.map((person) => (
        <PersonTile
          key={person.id}
          {...person}
          avatarUrl={null}
          selected={picked.includes(person.id)}
          onPress={() =>
            setPicked((ids) =>
              ids.includes(person.id) ? ids.filter((id) => id !== person.id) : [...ids, person.id],
            )
          }
        />
      ))}
      <AddPersonTile label="Outra pessoa" onPress={() => {}} />
    </PersonTileGrid>
  );
}

function ShareAmounts({ amount }: { amount: string }) {
  const [out, setOut] = useState(["caio"]);
  return (
    <PersonTileGrid label="Quem consumiu" size="sm" words={[...PEOPLE.map((person) => person.label), amount]}>
      {PEOPLE.map((person) => {
        const selected = !out.includes(person.id);
        return (
          <PersonTile
            key={person.id}
            {...person}
            avatarUrl={null}
            size="sm"
            fadesOut
            selected={selected}
            detail={selected ? amount : "fora"}
            onPress={() => setOut((ids) => (selected ? [...ids, person.id] : ids.filter((id) => id !== person.id)))}
          />
        );
      })}
      <AddPersonTile label="Outra" actionLabel="Outra pessoa" size="sm" onPress={() => {}} />
    </PersonTileGrid>
  );
}

export const personTileExamples: ExampleSet = {
  slug: "person-tile",
  name: "PersonTile",
  group: "shared",
  source: "src/people/ui/person-tile.tsx",
  useWhen: "Use it to pick people by face from a short list, where one tap is the whole answer and each one can carry an amount.",
  examples: [
    { id: "pick", title: "Pick people", render: () => <PickPeople /> },
    { id: "shares", title: "With each part", render: () => <ShareAmounts amount="R$ 46,50" /> },
    { id: "shares-large", title: "With a large amount", render: () => <ShareAmounts amount="R$ 12.345,67" /> },
  ],
};
