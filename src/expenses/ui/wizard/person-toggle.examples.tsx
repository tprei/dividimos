import { useState } from "react";
import { PersonShareButton, PersonToggle } from "@/expenses/ui/wizard/person-toggle";
import type { ExampleSet } from "@/shared/ui/example";

const PEOPLE = [
  { id: "ana", name: "Ana Souza", label: "Ana", isGuest: false },
  { id: "caio", name: "Caio Ribeiro", label: "Caio", isGuest: false },
  { id: "guest-mari", name: "Mari", label: "Mari", isGuest: true },
  { id: "guest-bartolomeu", name: "Bartolomeu da Conceição", label: "Bartolomeu", isGuest: true },
];

const PARTS = [
  { person: PEOPLE[0], arc: { startDegrees: 0, sweepDegrees: 180 } },
  { person: PEOPLE[2], arc: { startDegrees: 180, sweepDegrees: 120 } },
  { person: PEOPLE[3], arc: { startDegrees: 300, sweepDegrees: 60 } },
];

function WhoHadIt({ startWith }: { startWith: string[] }) {
  const [eating, setEating] = useState(startWith);
  return (
    <div className="flex flex-wrap items-center gap-1">
      {PEOPLE.map((person) => {
        const selected = eating.includes(person.id);
        const place = eating.indexOf(person.id);
        const sweepDegrees = 360 / Math.max(1, eating.length);
        return (
          <PersonToggle
            key={person.id}
            {...person}
            avatarUrl={null}
            selected={selected}
            arc={selected ? { startDegrees: place * sweepDegrees, sweepDegrees } : undefined}
            onToggle={() => setEating((ids) => (selected ? ids.filter((id) => id !== person.id) : [...ids, person.id]))}
          />
        );
      })}
    </div>
  );
}

export const personToggleExamples: ExampleSet = {
  slug: "person-toggle",
  name: "PersonToggle",
  group: "shared",
  source: "src/expenses/ui/wizard/person-toggle.tsx",
  useWhen:
    "Use it for who had one item of a bill, where the lit part of the circle is each one's part, and use PersonTile where names have to show.",
  examples: [
    {
      id: "together",
      title: "Shared by a member and a guest",
      render: () => <WhoHadIt startWith={["ana", "guest-mari"]} />,
    },
    { id: "nobody", title: "Nobody yet", render: () => <WhoHadIt startWith={[]} /> },
    { id: "alone", title: "A guest alone", render: () => <WhoHadIt startWith={["guest-mari"]} /> },
    {
      id: "parts",
      title: "Different parts",
      render: () => (
        <div className="flex flex-wrap items-center gap-1">
          {PARTS.map(({ person, arc }) => (
            <PersonShareButton key={person.id} {...person} avatarUrl={null} selected arc={arc} onOpen={() => {}} />
          ))}
        </div>
      ),
    },
  ],
};
