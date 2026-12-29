import { useState } from "react";
import type { RoomParticipant, RoomView } from "@/rooms/domain/room";
import { activeParticipants } from "@/rooms/domain/room-snapshot";
import { hasSeenRoomGuide, rememberRoomGuide } from "@/rooms/infrastructure/room-guide-storage";

type Guide = "undecided" | "first-visit" | "asked" | "shut";

function selfInOpenRoom({ room }: RoomView): RoomParticipant | undefined {
  if (room.status !== "open") return undefined;
  return activeParticipants(room).find(({ id }) => id === room.selfParticipantId);
}

function isNewToRoom(view: RoomView): boolean {
  const self = selfInOpenRoom(view);
  return (
    self !== undefined &&
    !self.done &&
    view.room.claims.every(({ participantId }) => participantId !== self.id) &&
    !hasSeenRoomGuide(view.role)
  );
}

export interface RoomGuideState {
  open: boolean;
  holdsInvite: boolean;
  show: () => void;
  close: () => void;
}

export function useRoomGuide(view: RoomView | null): RoomGuideState {
  const [guide, setGuide] = useState<Guide>("undecided");
  if (view && guide === "undecided") setGuide(isNewToRoom(view) ? "first-visit" : "shut");
  if (view && guide === "first-visit" && !selfInOpenRoom(view)) setGuide("shut");

  return {
    open: guide === "first-visit" || guide === "asked",
    holdsInvite: guide === "first-visit",
    show: () => setGuide("asked"),
    close: () => {
      if (view) rememberRoomGuide(view.role);
      setGuide("shut");
    },
  };
}
