import type { ExampleSet } from "@/shared/ui/example";
import { AmountHeroCard } from "@/shared/ui/amount-hero-card";
import { Money } from "@/shared/ui/money";
import { Button } from "@/shared/ui/button";
import { Receipt } from "lucide-react";

function billEyebrow(title: string) {
  return (
    <>
      <Receipt aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0">{title}</span>
    </>
  );
}

export const amountHeroCardExamples: ExampleSet = {
  slug: "amount-hero-card",
  name: "AmountHeroCard",
  group: "shared",
  source: "src/shared/ui/amount-hero-card.tsx",
  useWhen:
    "Use it for the one headline amount of a screen, such as a balance or someone's share, with optional details underneath, while amounts inside rows use Money.",
  examples: [
    {
      id: "details",
      title: "With details",
      render: () => (
        <AmountHeroCard
          label="Seu saldo"
          cents={3445}
          tone="auto"
          details={[
            { label: "A pagar", value: <Money cents={8900} size="sm" tone="negative" /> },
            { label: "A receber", value: <Money cents={12345} size="sm" tone="positive" /> },
          ]}
        />
      ),
    },
    {
      id: "tones",
      title: "Tones and eyebrow",
      render: () => (
        <div className="flex flex-col gap-3">
          <AmountHeroCard
            label="Sua parte na conta"
            cents={4290}
            tone="negative"
            eyebrow={billEyebrow("Jantar de sábado")}
          />
          <AmountHeroCard label="Saldo com Ana" cents={0} tone="neutral" />
        </div>
      ),
    },
    {
      id: "action",
      title: "With the one thing to do about it",
      render: () => (
        <div className="flex flex-col gap-3">
          <AmountHeroCard
            label="Você deve pra Bruno"
            cents={8990}
            tone="negative"
            className="p-4"
            action={<Button className="px-6">Pagar</Button>}
          />
          <AmountHeroCard
            label="Você recebe de Maria Fernanda Souza"
            cents={123456789}
            tone="positive"
            className="p-4"
            action={<Button className="px-6">Cobrar</Button>}
          />
        </div>
      ),
    },
    {
      id: "footer",
      title: "With a full-width action under the details",
      render: () => (
        <AmountHeroCard
          label="Sua parte"
          cents={4200}
          tone="negative"
          className="p-4"
          details={[
            { label: "Total da conta", value: <Money cents={16800} size="sm" /> },
            { label: "Quem pagou", value: "Caio" },
          ]}
          footer={<Button className="h-12 w-full text-base">Pagar R$ 42,00 pra Caio</Button>}
        />
      ),
    },
    {
      id: "loading",
      title: "Loading and static",
      render: () => (
        <div className="flex flex-col gap-3">
          <AmountHeroCard
            label="A receber"
            cents={null}
            loading
            details={[
              { label: "A pagar", value: <Money cents={8900} size="sm" tone="negative" /> },
              { label: "A receber", value: <Money cents={12345} size="sm" tone="positive" /> },
            ]}
          />
          <AmountHeroCard label="Saldo com Ana" cents={null} />
        </div>
      ),
    },
    {
      id: "long-text",
      title: "Long PT-BR text",
      render: () => (
        <AmountHeroCard
          label="Você deve pra Maria Fernanda Souza Albuquerque"
          cents={1234567}
          tone="negative"
          eyebrow={billEyebrow("Churrasco de aniversário da família com fornecedores de bebida")}
          details={[
            { label: "A pagar", value: <Money cents={784567} size="sm" tone="negative" /> },
            { label: "Já pago", value: <Money cents={450000} size="sm" tone="neutral" /> },
          ]}
        />
      ),
    },
  ],
};
