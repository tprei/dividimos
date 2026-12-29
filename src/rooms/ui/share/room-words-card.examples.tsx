import { RoomWordsCard, type RoomWordsState } from "@/rooms/ui/share/room-words-card";
import type { ExampleSet } from "@/shared/ui/example";

function Card({ state }: { state: RoomWordsState }) {
  return (
    <div className="light-object max-w-sm rounded-2xl border border-border bg-paper p-4 text-obj-ink">
      <RoomWordsCard state={state} onSwap={() => undefined} onRetry={() => undefined} />
    </div>
  );
}

const words = { first: "ganso", second: "drone" };

export const roomWordsCardExamples: ExampleSet = {
  slug: "room-words-card",
  name: "RoomWordsCard",
  group: "shared",
  source: "src/rooms/ui/share/room-words-card.tsx",
  useWhen: "Use it beside the QR code of a room, for whoever is at the table and would rather type than scan.",
  examples: [
    { id: "ready", title: "Ready to say out loud", render: () => <Card state={{ status: "ready", words, swapping: false }} /> },
    { id: "swapping", title: "Choosing other words", render: () => <Card state={{ status: "ready", words, swapping: true }} /> },
    { id: "loading", title: "While the words are chosen", render: () => <Card state={{ status: "loading" }} /> },
    {
      id: "failed",
      title: "Without a connection",
      render: () => <Card state={{ status: "failed", message: "Não deu para falar com o servidor. Tente de novo." }} />,
    },
  ],
};
