import { Plus, Users } from "lucide-react";
import type { FaceGroup, PickFace } from "@/rooms/domain/old-board/pick-rows";
import { RoomParticipantAvatar } from "@/rooms/ui/board/room-participant-avatar";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";
import { cn } from "@/shared/ui/cn";

export type RoomFacesSize = "row" | "unit" | "small-unit";

const MOST_FACES = 3;

const ALONE: Record<RoomFacesSize, string> = {
  row: "size-10 text-sm",
  unit: "size-10 text-sm",
  "small-unit": "size-9 text-xs",
};

const TOGETHER: Record<RoomFacesSize, { face: string; overlap: string }> = {
  row: { face: "size-9 text-xs", overlap: "-space-x-1.5" },
  unit: { face: "size-7 text-2xs", overlap: "-space-x-1" },
  "small-unit": { face: "size-7 text-2xs", overlap: "-space-x-1" },
};

export function RoomFace({ face, people, className }: { face: PickFace; people: RoomPeople; className?: string }) {
  const person = people.active.find(({ id }) => id === face.participantId);
  if (!person) return null;
  return (
    <RoomParticipantAvatar
      id={person.id}
      person={person}
      size="md"
      className={cn(
        "animate-in border-0 duration-150 fade-in-0 zoom-in-75 motion-reduce:animate-none",
        className,
        face.marked && "relative z-10 ring-2 ring-primary",
      )}
    />
  );
}

export function EmptyFace({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-full border-2 border-dashed border-muted-foreground/45 text-muted-foreground",
        className,
      )}
    >
      <Plus className="size-4.5" strokeWidth={2.5} />
    </span>
  );
}

export function EveryoneFace({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-foreground", className)}
    >
      <Users className="size-5" />
    </span>
  );
}

export function RoomFaces({ group, people, size }: { group: FaceGroup; people: RoomPeople; size: RoomFacesSize }) {
  const { faces, everyone } = group;
  if (faces.length === 0) return <EmptyFace className={ALONE[size]} />;
  if (everyone) {
    const marked = faces.some((face) => face.marked);
    return <EveryoneFace className={cn(ALONE[size], marked && "ring-2 ring-primary")} />;
  }
  if (faces.length === 1) return <RoomFace face={faces[0]} people={people} className={ALONE[size]} />;
  const { face: faceClass, overlap } = TOGETHER[size];
  const hidden = faces.length - MOST_FACES;
  return (
    <span aria-hidden="true" className={cn("isolate flex items-center", overlap)}>
      {faces.slice(0, MOST_FACES).map((face) => (
        <RoomFace key={face.participantId} face={face} people={people} className={cn("ring-2 ring-card", faceClass)} />
      ))}
      {hidden > 0 && (
        <span
          className={cn(
            "relative flex shrink-0 items-center justify-center rounded-full bg-muted font-semibold text-foreground tabular-nums ring-2 ring-card",
            faceClass,
          )}
        >
          +{hidden}
        </span>
      )}
    </span>
  );
}
