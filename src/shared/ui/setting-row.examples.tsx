import { Bell, LifeBuoy, Moon, QrCode, Receipt, Trash2 } from "lucide-react";
import { useState } from "react";
import type { ExampleSet } from "@/shared/ui/example";
import { SectionCard } from "@/shared/ui/section-card";
import { SettingRow, SettingSwitch } from "@/shared/ui/setting-row";

const noop = () => undefined;

function Switches() {
  const [dark, setDark] = useState(false);
  return (
    <SectionCard className="w-full max-w-sm">
      <SettingSwitch icon={Moon} title="Modo escuro" checked={dark} onCheckedChange={setDark} />
      <SettingSwitch
        icon={Bell}
        title="Receber neste aparelho"
        detail="Contas novas, pagamentos e mensagens"
        checked
        onCheckedChange={noop}
      />
      <SettingSwitch
        icon={Receipt}
        title="Contas"
        detail="Contas novas, editadas ou excluídas"
        checked={false}
        disabled
        onCheckedChange={noop}
        problem="Não deu para salvar essa opção. Tente de novo."
      />
    </SectionCard>
  );
}

export const settingRowExamples: ExampleSet = {
  slug: "setting-row",
  name: "SettingRow",
  group: "shared",
  source: "src/shared/ui/setting-row.tsx",
  useWhen:
    "Use it inside a SectionCard for one entry of a settings list, which opens another screen or flips a switch in place.",
  examples: [
    {
      id: "links",
      title: "Opens something",
      render: () => (
        <SectionCard className="w-full max-w-sm">
          <SettingRow
            icon={QrCode}
            title="Chave Pix"
            note="E-mail"
            detail="g**********s@test.dividimos.local"
            onClick={noop}
          />
          <SettingRow icon={LifeBuoy} title="Suporte" href="/suporte" />
          <SettingRow
            icon={Trash2}
            tone="danger"
            title="Excluir sua conta do Dividimos"
            detail="Apaga seus dados pessoais e tira você de todos os grupos."
            onClick={noop}
          />
        </SectionCard>
      ),
    },
    { id: "switches", title: "Flips in place", render: () => <Switches /> },
    {
      id: "disabled",
      title: "Cannot be opened yet",
      render: () => (
        <SectionCard className="w-full max-w-sm">
          <SettingRow
            icon={QrCode}
            title="Chave Pix"
            detail="Desbloqueie sua conta neste aparelho para ver sua chave Pix."
            onClick={noop}
            disabled
          />
        </SectionCard>
      ),
    },
  ],
};
