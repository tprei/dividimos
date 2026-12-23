import { Bell, Download } from "lucide-react";
import type { ExampleSet } from "@/components/design/example";
import { NudgeRow } from "@/components/shared/nudge-row";
import { UserAvatar } from "@/components/shared/user-avatar";

const noop = () => undefined;

export const nudgeRowExamples: ExampleSet = {
  slug: "nudge-row",
  name: "NudgeRow",
  group: "shared",
  source: "src/components/shared/nudge-row.tsx",
  useWhen:
    "Use it on a screen people already visit to ask for one thing that just became useful, and use a dialog when they have to decide before going on.",
  examples: [
    {
      id: "paid",
      title: "Back from the bank",
      render: () => <NudgeRow icon={<UserAvatar id="u-caio" name="Caio Lima" size="sm" />} title="Já pagou Caio Lima?" action="Já paguei" onAction={noop} onDismiss={noop} />,
    },
    {
      id: "notify",
      title: "After the first bill",
      render: () => <NudgeRow icon={<Bell />} title="Saiba na hora quando Bia pagar" action="Me avise" onAction={noop} onDismiss={noop} />,
    },
    {
      id: "busy",
      title: "Two lines, while it works",
      render: () => (
        <NudgeRow icon={<Download />} title="Abra o Dividimos direto da tela inicial, sem o navegador" action="Instalar" onAction={noop} onDismiss={noop} busy />
      ),
    },
  ],
};
