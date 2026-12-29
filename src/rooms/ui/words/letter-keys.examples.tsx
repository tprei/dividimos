import { LetterKeys } from "@/rooms/ui/words/letter-keys";
import type { ExampleSet } from "@/shared/ui/example";

const nothing = () => undefined;

export const letterKeysExamples: ExampleSet = {
  slug: "letter-keys",
  name: "LetterKeys",
  group: "shared",
  source: "src/rooms/ui/words/letter-keys.tsx",
  useWhen:
    "Use it for typing the two words of a room, where every key that leads nowhere can be ruled out, and move to Input for anything else a person writes.",
  examples: [
    {
      id: "first-letter",
      title: "Before the first letter",
      render: () => <LetterKeys next={new Set("QERTUIOPASDFGJLZCVBNM")} canErase={false} onLetter={nothing} onErase={nothing} />,
    },
    {
      id: "narrowed",
      title: "After two letters",
      render: () => <LetterKeys next={new Set("DL")} canErase onLetter={nothing} onErase={nothing} />,
    },
  ],
};
