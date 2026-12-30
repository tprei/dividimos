import { NumberTiles, type NumberTilesProps } from "@/rooms/ui/number/number-tiles";
import type { ExampleSet } from "@/shared/ui/example";

function Tiles(props: NumberTilesProps) {
  return (
    <div className="max-w-64">
      <NumberTiles {...props} />
    </div>
  );
}

export const numberTilesExamples: ExampleSet = {
  slug: "number-tiles",
  name: "NumberTiles",
  group: "shared",
  source: "src/rooms/ui/number/number-tiles.tsx",
  useWhen: "Use it for the four digits of a room, both where the host reads them out and where somebody types them.",
  examples: [
    { id: "empty", title: "Waiting for the first digit", render: () => <Tiles digits="" /> },
    { id: "typing", title: "Two digits in", render: () => <Tiles digits="48" /> },
    { id: "whole", title: "The whole number", render: () => <Tiles digits="4827" /> },
    { id: "found", title: "A room answers to it", render: () => <Tiles digits="4827" verdict="found" /> },
    { id: "wrong", title: "No room answers to it", render: () => <Tiles digits="4827" verdict="wrong" /> },
  ],
};
