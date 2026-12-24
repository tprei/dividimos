import { Activity } from "lucide-react";
import { AvatarStack } from "@/people/ui/avatar-stack";
import type { RecentRoomActivity, RoomItem, RoomParticipant } from "@/rooms/domain/room";
import { roomActivityText } from "@/rooms/domain/room-activity-text";

interface RoomActivityProps {
  activity: RecentRoomActivity | null;
  participants: RoomParticipant[];
  items: RoomItem[];
  selfParticipantId: string;
  connected: boolean;
}

function timeLabel(observedAt: Date): string {
  return new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit" }).format(observedAt);
}

export function RoomActivity({ activity, participants, items, selfParticipantId, connected }: RoomActivityProps) {
  if (!activity) return null;

  const observedAt = new Date(activity.observedAt);
  const joinParticipants =
    activity.kind === "joined"
      ? activity.participantIds
          .map((id) => participants.find((participant) => participant.id === id))
          .filter((participant): participant is RoomParticipant => participant !== undefined)
      : [];

  return (
    <div className="flex min-w-0 items-center gap-3 border-l-2 border-primary py-2 pl-3 text-sm text-muted-foreground">
      {joinParticipants.length > 0 ? (
        <span aria-hidden="true">
          <AvatarStack people={joinParticipants.map((person) => ({ ...person, name: person.displayName }))} surface="muted" />
        </span>
      ) : (
        <Activity className="size-4 shrink-0 text-primary-text" aria-hidden="true" />
      )}
      <span className="min-w-0 flex-1 break-words font-medium text-foreground" aria-live="polite">
        {roomActivityText(activity, participants, items, selfParticipantId)}
      </span>
      <time
        className="shrink-0 whitespace-nowrap text-xs tabular-nums"
        dateTime={observedAt.toISOString()}
        title={`Visto às ${timeLabel(observedAt)}`}
      >
        {timeLabel(observedAt)}
      </time>
      {connected && (
        <span
          className="size-2 shrink-0 rounded-full bg-success"
          aria-label="Conectado"
          title="Conectado"
        />
      )}
    </div>
  );
}
