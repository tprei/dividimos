import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import { CheckLine } from "@/expenses/ui/wizard/check-line";
import { WhoIsIn } from "@/expenses/ui/wizard/who-is-in";
import { UserAvatar } from "@/people/ui/user-avatar";
import type { ExampleSet } from "@/shared/ui/example";
import { SectionCard } from "@/shared/ui/section-card";

function person(id: string, name: string, label: string, isGuest = false): SplitPerson {
  return { id, name, label, avatarUrl: null, isGuest };
}

const marina = person("marina", "Marina Prado", "Você");
const caio = person("caio", "Caio Nunes", "Caio");
const joao = person("guest-joao", "João", "João", true);
const nina = person("nina", "Nina Teles", "Nina");

const floripa = [
  marina,
  caio,
  person("bia", "Bia Ferraz", "Bia"),
  person("rafa", "Rafa Moreira", "Rafa"),
  person("duda", "Duda Lins", "Duda"),
  nina,
  joao,
  person("guest-lu", "Lu", "Lu", true),
];

const bigTrip = [
  ...floripa,
  person("leo", "Léo Andrade", "Léo"),
  person("tati", "Tatiana Reis", "Tatiana"),
  person("guest-gui", "Gui", "Gui", true),
  person("guest-malu", "Malu", "Malu", true),
];

interface DivideLineProps {
  people: readonly SplitPerson[];
  outIds?: readonly string[];
  each: string;
}

function DivideLine({ people, outIds = [], each }: DivideLineProps) {
  const includedIds = people.map(({ id }) => id).filter((id) => !outIds.includes(id));
  return (
    <CheckLine
      label="Divide"
      value={outIds.length > 0 ? `Igual entre ${includedIds.length}` : "Igual"}
      note={
        <>
          {each} cada
          <WhoIsIn people={people} includedIds={includedIds} />
        </>
      }
      action="Mudar"
      onAct={() => undefined}
    />
  );
}

function BillCard(props: DivideLineProps) {
  return (
    <SectionCard className="gradient-mesh">
      <CheckLine
        label="Pagou"
        leading={<UserAvatar id={marina.id} name={marina.name} size="sm" />}
        value="Você"
        action="Trocar"
        onAct={() => undefined}
      />
      <DivideLine {...props} />
    </SectionCard>
  );
}

export const whoIsInExamples: ExampleSet = {
  slug: "who-is-in",
  name: "WhoIsIn",
  group: "shared",
  source: "src/expenses/ui/wizard/who-is-in.tsx",
  useWhen:
    "Use it in the note of a CheckLine to show the faces a bill is divided among, and use PersonTile when a tap has to change that.",
  examples: [
    {
      id: "one-out",
      title: "One person out",
      render: () => <BillCard people={floripa} outIds={["nina"]} each="R$ 80,00" />,
    },
    { id: "everyone", title: "Nobody out", render: () => <BillCard people={floripa} each="R$ 70,00" /> },
    { id: "two-people", title: "Two people", render: () => <BillCard people={[marina, joao]} each="R$ 280,00" /> },
    { id: "twelve", title: "Twelve people", render: () => <BillCard people={bigTrip} each="R$ 46,66" /> },
  ],
};
