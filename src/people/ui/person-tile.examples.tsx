import { useState } from "react";
import { guestCannotPay } from "@/people/domain/guest-payer";
import { AddPersonTile, PersonTile, PersonTileGrid, PersonTileSkeleton, TapNote } from "@/people/ui/person-tile";
import type { ExampleSet } from "@/shared/ui/example";

const PEOPLE = [
  { id: "ana", name: "Ana Souza", label: "Ana", isGuest: false },
  { id: "caio", name: "Caio Ribeiro", label: "Caio", isGuest: false },
  { id: "maximiliano", name: "Maximiliano Fontoura", label: "Maximiliano", isGuest: false },
  { id: "joao-1", name: "João Silva", label: "João S.", isGuest: false },
  { id: "guest-mari", name: "Mari", label: "Mari", isGuest: true },
];

const WHO_PAID = [
  ...PEOPLE,
  { id: "guest-bartolomeu", name: "Bartolomeu da Conceição", label: "Bartolomeu", isGuest: true },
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
            setPicked((ids) => (ids.includes(person.id) ? ids.filter((id) => id !== person.id) : [...ids, person.id]))
          }
        />
      ))}
      <AddPersonTile label="Outra pessoa" onPress={() => {}} />
    </PersonTileGrid>
  );
}

function WhoPaid() {
  const [paying, setPaying] = useState("ana");
  return (
    <PersonTileGrid label="Quem pagou" size="sm" words={[...WHO_PAID.map((person) => person.label), "46,50"]}>
      {WHO_PAID.map((person) => (
        <PersonTile
          key={person.id}
          {...person}
          avatarUrl={null}
          size="sm"
          whyNot={person.isGuest ? guestCannotPay(person.label) : undefined}
          joining={person.id === "caio" || person.id === "joao-1"}
          selected={person.id === paying}
          detail={person.id === paying ? "R$ 46,50" : null}
          onPress={() => setPaying(person.id)}
        />
      ))}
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
            detail={selected ? amount : ""}
            onPress={() => setOut((ids) => (selected ? [...ids, person.id] : ids.filter((id) => id !== person.id)))}
          />
        );
      })}
      <AddPersonTile label="Outra" actionLabel="Outra pessoa" size="sm" onPress={() => {}} />
    </PersonTileGrid>
  );
}

function InvitedToGroup() {
  const [out, setOut] = useState(["joao-1"]);
  return (
    <PersonTileGrid label="Quem entra na conta" words={PEOPLE.map((person) => person.label)}>
      {PEOPLE.map((person) => {
        const selected = !out.includes(person.id);
        return (
          <PersonTile
            key={person.id}
            {...person}
            avatarUrl={null}
            fadesOut
            invited={person.id === "caio" || person.id === "joao-1"}
            selected={selected}
            onPress={() => setOut((ids) => (selected ? [...ids, person.id] : ids.filter((id) => id !== person.id)))}
          />
        );
      })}
    </PersonTileGrid>
  );
}

function MembersAndGuests() {
  const [picked, setPicked] = useState(["ana", "guest-mari"]);
  const people = WHO_PAID.filter(({ id }) => ["ana", "caio", "guest-mari", "guest-bartolomeu"].includes(id));
  return (
    <PersonTileGrid label="Quem entra na conta" words={people.map((person) => person.label)}>
      {people.map((person) => {
        const selected = picked.includes(person.id);
        return (
          <PersonTile
            key={person.id}
            {...person}
            avatarUrl={null}
            fadesOut
            selected={selected}
            onPress={() => setPicked((ids) => (selected ? ids.filter((id) => id !== person.id) : [...ids, person.id]))}
          />
        );
      })}
    </PersonTileGrid>
  );
}

function PeopleOnTheirWay() {
  return (
    <div role="status" aria-label="Carregando pessoas">
      <PersonTileGrid label="Pessoas" words={["pessoa"]}>
        {PEOPLE.map((person) => (
          <PersonTileSkeleton key={person.id} />
        ))}
      </PersonTileGrid>
    </div>
  );
}

export const personTileExamples: ExampleSet = {
  slug: "person-tile",
  name: "PersonTile",
  group: "shared",
  source: "src/people/ui/person-tile.tsx",
  useWhen:
    "Use it to pick people by face from a short list, where one tap is the whole answer and each one can carry an amount.",
  examples: [
    { id: "pick", title: "Pick people", render: () => <PickPeople /> },
    {
      id: "guests",
      title: "A picked member gets a ring, and a picked guest's own circle turns amber",
      render: () => <MembersAndGuests />,
    },
    {
      id: "joining",
      title: "People about to join the group, and guests whose tap says why they cannot be picked",
      render: () => <WhoPaid />,
    },
    { id: "shares", title: "With each part", render: () => <ShareAmounts amount="R$ 46,50" /> },
    { id: "shares-large", title: "With a large amount", render: () => <ShareAmounts amount="R$ 12.345,67" /> },
    {
      id: "invited",
      title: "Invited to the group, not in yet, which bringing them in says",
      render: () => <InvitedToGroup />,
    },
    {
      id: "said",
      title: "The line a tap says under the faces, with a long name",
      render: () => <TapNote note={{ text: "Bartolomeu da Conceição ainda não aceitou o convite", leaving: false }} />,
    },
    { id: "loading", title: "People on their way", render: () => <PeopleOnTheirWay /> },
  ],
};
