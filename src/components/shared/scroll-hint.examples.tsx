import { useRef } from "react";
import type { ExampleSet } from "@/components/design/example";
import { Money } from "@/components/shared/money";
import { ScrollHint } from "@/components/shared/scroll-hint";
import { Button } from "@/components/ui/button";
import { ListRow } from "@/components/ui/list-row";

type BillItem = { title: string; cents: number };

const BILL_ITEMS: readonly BillItem[] = [
  { title: "Mercado da semana", cents: 18450 },
  { title: "Gás de cozinha", cents: 11000 },
  { title: "Conta de luz", cents: 23870 },
  { title: "Internet da casa", cents: 12990 },
  { title: "Água e esgoto", cents: 6420 },
  { title: "Padaria", cents: 3850 },
  { title: "Feira de domingo", cents: 9720 },
  { title: "Farmácia", cents: 4590 },
  { title: "Combustível", cents: 27800 },
  { title: "Pizza da sexta", cents: 8900 },
  { title: "Lavanderia", cents: 4200 },
  { title: "Streaming", cents: 5590 },
  { title: "Academia", cents: 11990 },
  { title: "Seguro do carro", cents: 18900 },
];

function BillForm({ items }: { items: readonly BillItem[] }) {
  const footerRef = useRef<HTMLDivElement>(null);
  return (
    <div className="flex flex-col gap-3">
      {items.map((item) => (
        <ListRow
          key={item.title}
          title={item.title}
          subtitle="Dividido entre 4 pessoas"
          trailing={<Money cents={item.cents} size="sm" />}
        />
      ))}
      <div ref={footerRef}>
        <Button className="w-full">Salvar conta</Button>
      </div>
      <ScrollHint targetRef={footerRef} />
    </div>
  );
}

export const scrollHintExamples: ExampleSet = {
  slug: "scroll-hint",
  name: "ScrollHint",
  group: "shared",
  source: "src/components/shared/scroll-hint.tsx",
  useWhen:
    "Use it on a long form whose footer sits below the fold, where it stays on the right edge only while that footer is off screen, and skip it on short screens.",
  examples: [
    {
      id: "footer-below-fold",
      title: "Footer below fold",
      frame: "screen",
      render: () => <BillForm items={BILL_ITEMS} />,
    },
    {
      id: "footer-in-view",
      title: "Footer in view",
      render: () => <BillForm items={BILL_ITEMS.slice(0, 2)} />,
    },
  ],
};
