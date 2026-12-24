import type { RoomView } from "@/rooms/domain/room";
import type { RoomMoneyProjection } from "@/rooms/domain/room-preview";
import { RoomHostPerson } from "@/rooms/ui/board/room-host-controls";
import { RoomParticipantAvatar } from "@/rooms/ui/board/room-participant-avatar";

type RoomRosterProps = {
  view: RoomView;
  labels: ReadonlyMap<string, string>;
  money: RoomMoneyProjection | null;
  disabled: boolean;
  removingIds: readonly string[];
  onRemove: (participantId: string) => Promise<void>;
};

/** Everyone in the room. Guests only hear it, because the host's list is the one with actions. */
export function RoomRoster({ view, labels, money, disabled, removingIds, onRemove }: RoomRosterProps) {
  const isHost = view.role === "host";
  const roster = view.room.participants
    .filter((participant) => !participant.removed || participant.erased)
    .sort((left, right) => left.ordinal - right.ordinal);
  return (
    <section className={isHost ? "space-y-2" : "sr-only"} aria-labelledby="room-roster-heading">
      <h2 id="room-roster-heading" className="text-sm font-semibold">Na sala</h2>
      <ul className="flex gap-2 overflow-x-auto pb-1">
        {roster.map((participant) => {
          const name = participant.displayName;
          const label = labels.get(participant.id) ?? name;
          return (
            <li key={participant.id} aria-label={isHost ? undefined : name} className="shrink-0">
              {isHost ? (
                <RoomHostPerson
                  participant={participant}
                  label={label}
                  money={money?.byParticipant[participant.id]}
                  disabled={disabled}
                  removable={view.room.status === "open"}
                  pending={removingIds.includes(participant.id)}
                  onRemove={onRemove}
                />
              ) : (
                <span className="flex h-9 items-center gap-1.5 rounded-full border bg-card py-1 pr-3 pl-1.5">
                  <RoomParticipantAvatar id={participant.id} person={participant} size="xs" />
                  <span title={name} className="max-w-40 truncate text-xs font-medium">{label}</span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
