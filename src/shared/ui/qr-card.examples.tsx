import type { ExampleSet } from "@/shared/ui/example";
import { Money } from "@/shared/ui/money";
import { QrCard } from "@/shared/ui/qr-card";

const pixCode =
  "00020126580014br.gov.bcb.pix0136a1b2c3d4-0000-4000-8000-0123456789ab5204000053039865406172.385802BR5917DIVIDIMOS DEMO6009SAO PAULO62070503***63044F3A";

function Face({ initials }: { initials: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-8 shrink-0 items-center justify-center rounded-full border border-primary/25 bg-primary/15 text-xs font-bold text-primary-text"
    >
      {initials}
    </span>
  );
}

export const qrCardExamples: ExampleSet = {
  slug: "qr-card",
  name: "QrCard",
  group: "shared",
  source: "src/shared/ui/qr-card.tsx",
  useWhen:
    "Use it every time a person shows a code to another phone, and use QrCode alone only inside a card that already names the owner.",
  examples: [
    {
      id: "pix",
      title: "Pix to one person",
      render: () => (
        <QrCard
          value={pixCode}
          label="QR Pix de R$ 172,38"
          face={<Face initials="CL" />}
          title="Caio Lima"
          detail={<Money cents={17238} size="sm" />}
        />
      ),
    },
    {
      id: "group",
      title: "Invite to a group with a long name",
      render: () => (
        <QrCard
          value="https://www.dividimos.ai/join/pR4tyK9f#AAECAwQFBgcICQoLDA0ODw"
          label="QR code do convite"
          face={<Face initials="VT" />}
          title="Viagem pra Paraty com a família toda"
          detail="5 pessoas"
        />
      ),
    },
    {
      id: "alternative",
      title: "With another way in",
      render: () => (
        <QrCard
          value="https://www.dividimos.ai/join/paraty"
          label="QR code do convite"
          face={<Face initials="BE" />}
          title="Boteco da Esquina"
          detail={<Money cents={25289} size="sm" />}
          alternative={<p className="text-center text-sm">ou digite o código no app</p>}
        />
      ),
    },
    {
      id: "loading",
      title: "While the code is prepared",
      render: () => (
        <QrCard
          value={null}
          label="QR Pix"
          face={<Face initials="BR" />}
          title="Bia Rocha"
          detail={<Money cents={23016} size="sm" />}
        />
      ),
    },
    {
      id: "blank",
      title: "No code yet",
      render: () => (
        <QrCard
          value={null}
          label="QR code do convite de Duda"
          face={<Face initials="DU" />}
          title="Duda"
          detail="Churrasco de domingo"
          blank="Quem abrir o link assume a parte de Duda."
        />
      ),
    },
  ],
};
