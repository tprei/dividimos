import { Bell } from "lucide-react";
import type { ExampleSet } from "@/shared/ui/example";
import { NudgeRow } from "@/shell/ui/home/nudge-row";
import { UserAvatar } from "@/people/ui/user-avatar";

const noop = () => undefined;

export const nudgeRowExamples: ExampleSet = {
  slug: "nudge-row",
  name: "NudgeRow",
  group: "shared",
  source: "src/shell/ui/home/nudge-row.tsx",
  useWhen:
    "Use it on a screen people already visit to ask for one thing that just became useful, and use a dialog when they have to decide before going on.",
  examples: [
    {
      id: "paid",
      title: "Back from the bank",
      render: () => (
        <NudgeRow
          icon={<UserAvatar id="u-caio" name="Caio Lima" size="sm" />}
          title="Já pagou Caio Lima?"
          action="Já paguei"
          onAction={noop}
          onDismiss={noop}
        />
      ),
    },
    {
      id: "notify",
      title: "After the first bill",
      render: () => (
        <NudgeRow
          icon={<Bell />}
          title="Saiba na hora quando Bia pagar"
          action="Me avise"
          onAction={noop}
          onDismiss={noop}
        />
      ),
    },
    {
      id: "opening",
      title: "Opening what was asked",
      render: () => (
        <NudgeRow
          icon={<UserAvatar id="u-caio" name="Caio Lima" size="sm" />}
          title="Já pagou Caio Lima?"
          action="Já paguei"
          onAction={noop}
          onDismiss={noop}
          pendingLabel="Abrindo…"
        />
      ),
    },
    {
      id: "busy",
      title: "Two lines, while it works",
      render: () => (
        <NudgeRow
          icon={<Bell />}
          title="Saiba na hora quando entrar conta nova"
          action="Me avise"
          onAction={noop}
          onDismiss={noop}
          busy
        />
      ),
    },
  ],
};
