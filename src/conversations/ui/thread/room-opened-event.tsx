"use client";

import type { GroupEvent } from "@/conversations/domain/message";
import { RoomOpenedCard } from "@/conversations/ui/thread/room-opened-card";
import { TimelineRow } from "@/conversations/ui/thread/timeline-row";
import type { GroupPerson } from "@/groups/domain/event-names";
import { selectRoomAccess, selectRoomSummary } from "@/rooms/application/rooms-selectors";
import type { OpenableGroupRoom } from "@/rooms/ui/list/use-open-group-room";
import { useAppStore } from "@/store/app-store";

interface RoomOpenedEventProps {
  event: GroupEvent;
  meId: string;
  actorName: string;
  people: readonly GroupPerson[];
  pendingRoomId: string | null;
  onOpenRoom: (room: OpenableGroupRoom) => void;
  onOpenPerson?: (userId: string) => void;
}

export function RoomOpenedEvent({
  event,
  meId,
  actorName,
  people,
  pendingRoomId,
  onOpenRoom,
  onOpenPerson,
}: RoomOpenedEventProps) {
  const payloadRoomId = event.payload.roomId;
  const roomId = typeof payloadRoomId === "string" ? payloadRoomId : "";
  const summary = useAppStore((state) => selectRoomSummary(state, roomId));
  const access = useAppStore((state) =>
    summary === null ? "none" : selectRoomAccess(state, summary, meId, event.assignmentRoomAccess),
  );
  if (summary === null) return null;

  return (
    <TimelineRow people={people} viewerId={meId} onOpenPerson={onOpenPerson}>
      <RoomOpenedCard
        summary={summary}
        actorName={actorName}
        viewerId={meId}
        joined={access === "joined"}
        removed={access === "removed"}
        pending={pendingRoomId === summary.id}
        disabled={pendingRoomId !== null}
        onOpenRoom={() => onOpenRoom(summary)}
      />
    </TimelineRow>
  );
}
