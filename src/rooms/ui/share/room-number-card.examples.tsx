import { RoomNumberCard, type RoomNumberState } from "@/rooms/ui/share/room-number-card";
import type { ExampleSet } from "@/shared/ui/example";

function Card({ state }: { state: RoomNumberState }) {
  return (
    <div className="light-object max-w-sm rounded-2xl border border-border bg-paper p-4 text-obj-ink">
      <RoomNumberCard state={state} onRenew={() => undefined} />
    </div>
  );
}

export const roomNumberCardExamples: ExampleSet = {
  slug: "room-number-card",
  name: "RoomNumberCard",
  group: "shared",
  source: "src/rooms/ui/share/room-number-card.tsx",
  useWhen: "Use it beside the QR code of a room, for whoever is at the table and would rather type than scan.",
  examples: [
    { id: "ready", title: "Ready to say out loud", render: () => <Card state={{ status: "ready", digits: "4827" }} /> },
    { id: "loading", title: "While the number is made", render: () => <Card state={{ status: "loading" }} /> },
    { id: "expired", title: "After five minutes", render: () => <Card state={{ status: "expired" }} /> },
    {
      id: "failed",
      title: "Without a connection",
      render: () => <Card state={{ status: "failed", message: "Não deu para falar com o servidor. Tente de novo." }} />,
    },
  ],
};
