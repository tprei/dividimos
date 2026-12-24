"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { splitRoomLeftovers } from "@/rooms/application/divide-leftovers";
import { useRoomStore } from "@/rooms/application/room-store";
import type { RoomLeftoverItemRevision } from "@/rooms/ui/leftovers/room-leftovers";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import type { RoomEntry } from "./use-room-entry";
import type { RoomNotices } from "./use-room-notices";

/** The host's screen for dividing what nobody claimed. */
export function useRoomLeftovers(roomId: string, { connected, view }: RoomEntry, notices: RoomNotices) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ownSplit = useRef(false);

  const announceTaken = useEffectEvent(notices.queueTakenLeftovers);
  useEffect(() => {
    if (!open) return;
    return useRoomStore.subscribe((state, previous) => {
      if (ownSplit.current) return;
      const before = previous.rooms[roomId]?.view?.room;
      const after = state.rooms[roomId]?.view?.room;
      if (!before || !after || before === after) return;
      announceTaken(before, after);
    });
  }, [open, roomId]);

  function show(next: boolean) {
    notices.clearLeftovers();
    setError(null);
    setOpen(next);
  }

  async function split(items: RoomLeftoverItemRevision[], participantIds: string[]) {
    if (view?.role !== "host" || view.room.status !== "open" || !connected || pending) return;
    setPending(true);
    setError(null);
    ownSplit.current = true;
    try {
      await splitRoomLeftovers({ roomId, items, participantIds });
      haptics.success();
      show(false);
    } catch (splitError) {
      haptics.error();
      setError(requestErrorMessage(splitError));
    } finally {
      ownSplit.current = false;
      setPending(false);
    }
  }

  return { open, setOpen, show, pending, error, split };
}

export type RoomLeftoversState = ReturnType<typeof useRoomLeftovers>;
