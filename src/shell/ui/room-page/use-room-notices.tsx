"use client";

import { useRef, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import type { RoomBoardNotice } from "@/rooms/ui/old-board/room-notice";

export function useRoomNotices() {
  const [notice, setNotice] = useState<RoomBoardNotice | null>(null);
  const lastId = useRef(0);

  function nextId(): number {
    lastId.current += 1;
    return lastId.current;
  }

  function dismiss(id: number) {
    setNotice((current) => (current?.id === id ? null : current));
  }

  function show(icon: ReactNode, text: string) {
    const id = nextId();
    setNotice({ id, icon, children: text, durationMs: 4000, onDone: () => dismiss(id) });
  }

  function showWithUndo(text: string, run: () => void) {
    const id = nextId();
    setNotice({
      id,
      icon: <Check />,
      children: text,
      durationMs: 6000,
      onDone: () => dismiss(id),
      actionLabel: "Desfazer",
      onAction: () => {
        dismiss(id);
        run();
      },
    });
  }

  return { notice, show, showWithUndo, clear: () => setNotice(null) };
}

export type RoomNotices = ReturnType<typeof useRoomNotices>;
