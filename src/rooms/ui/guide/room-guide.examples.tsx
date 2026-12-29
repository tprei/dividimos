"use client";

import { useState } from "react";
import type { GuideRole } from "@/rooms/ui/guide/guide-room";
import { RoomGuide } from "@/rooms/ui/guide/room-guide";
import { Button } from "@/shared/ui/button";
import type { ExampleSet } from "@/shared/ui/example";

function RoomGuideExample({ role }: { role: GuideRole }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        Como funciona
      </Button>
      <RoomGuide role={role} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

export const roomGuideExamples: ExampleSet = {
  slug: "room-guide",
  name: "RoomGuide",
  group: "shared",
  source: "src/rooms/ui/guide/room-guide.tsx",
  useWhen:
    "Use it for showing how a room works the first time somebody opens one, and move to EmptyState when the screen only has nothing in it yet.",
  examples: [
    { id: "host", title: "For who opened the room", frame: "screen", render: () => <RoomGuideExample role="host" /> },
    {
      id: "participant",
      title: "For who came through the link",
      frame: "screen",
      render: () => <RoomGuideExample role="participant" />,
    },
  ],
};
