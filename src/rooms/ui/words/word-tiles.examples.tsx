import { WordTiles, type WordTilesProps } from "@/rooms/ui/words/word-tiles";
import type { ExampleSet } from "@/shared/ui/example";

function Tiles(props: WordTilesProps) {
  return (
    <div className="max-w-sm">
      <WordTiles {...props} />
    </div>
  );
}

const pudim = { letters: "PUD", word: "pudim" };

export const wordTilesExamples: ExampleSet = {
  slug: "word-tiles",
  name: "WordTiles",
  group: "shared",
  source: "src/rooms/ui/words/word-tiles.tsx",
  useWhen: "Use it for one of the two words of a room, both where the host reads it out and where somebody types it.",
  examples: [
    { id: "empty", title: "Waiting for the first letter", render: () => <Tiles value={{ letters: "", word: null }} active /> },
    { id: "typing", title: "Two letters in", render: () => <Tiles value={{ letters: "PU", word: null }} active /> },
    { id: "whole", title: "Completed after three letters", render: () => <Tiles value={pudim} /> },
    { id: "found", title: "A room answers to it", render: () => <Tiles value={pudim} verdict="found" /> },
    { id: "wrong", title: "No room answers to it", render: () => <Tiles value={pudim} verdict="wrong" /> },
  ],
};
