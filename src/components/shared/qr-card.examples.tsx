import type { ExampleSet } from "@/components/design/example";
import { GroupAvatar } from "@/components/shared/group-avatar";
import { Money } from "@/components/shared/money";
import { QrCard } from "@/components/shared/qr-card";
import { UserAvatar } from "@/components/shared/user-avatar";

const pixCode =
  "00020126580014br.gov.bcb.pix0136a1b2c3d4-0000-4000-8000-0123456789ab5204000053039865406172.385802BR5917DIVIDIMOS DEMO6009SAO PAULO62070503***63044F3A";

export const qrCardExamples: ExampleSet = {
  slug: "qr-card",
  name: "QrCard",
  group: "shared",
  source: "src/components/shared/qr-card.tsx",
  useWhen:
    "Use it every time a person shows a code to another phone, and use QrCanvas alone only inside a card that already names the owner.",
  examples: [
    {
      id: "pix",
      title: "Pix to one person",
      render: () => (
        <QrCard
          value={pixCode}
          label="QR Pix de R$ 172,38"
          face={<UserAvatar id="u-caio" name="Caio Lima" size="sm" />}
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
          value="https://www.dividimos.ai/join/paraty"
          label="QR code do convite"
          face={<GroupAvatar groupId="g-paraty" name="Viagem pra Paraty com a família toda" size="sm" />}
          title="Viagem pra Paraty com a família toda"
          detail="5 pessoas"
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
          face={<UserAvatar id="u-bia" name="Bia Rocha" size="sm" />}
          title="Bia Rocha"
          detail={<Money cents={23016} size="sm" />}
        />
      ),
    },
  ],
};
