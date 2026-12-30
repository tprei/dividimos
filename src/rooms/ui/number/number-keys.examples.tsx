import { NumberKeys } from "@/rooms/ui/number/number-keys";
import type { ExampleSet } from "@/shared/ui/example";

const nothing = () => undefined;

export const numberKeysExamples: ExampleSet = {
  slug: "number-keys",
  name: "NumberKeys",
  group: "shared",
  source: "src/rooms/ui/number/number-keys.tsx",
  useWhen:
    "Use it for typing the number of a room, where the camera shares the screen, and move to Input for any other number.",
  examples: [
    {
      id: "empty",
      title: "Nothing typed",
      render: () => <NumberKeys disabled={false} canErase={false} onDigit={nothing} onErase={nothing} />,
    },
    {
      id: "typing",
      title: "Something to erase",
      render: () => <NumberKeys disabled={false} canErase onDigit={nothing} onErase={nothing} />,
    },
    {
      id: "opening",
      title: "While the room opens",
      render: () => <NumberKeys disabled canErase={false} onDigit={nothing} onErase={nothing} />,
    },
  ],
};
