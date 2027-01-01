import { ChevronDown, Plus, Users } from "lucide-react";
import type { FaceGroup, PickFace } from "@/rooms/domain/pick-rows";
import { RoomParticipantAvatar } from "@/rooms/ui/board/room-participant-avatar";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";
import { cn } from "@/shared/ui/cn";

export type RoomFacesSize = "large" | "small";

/** Around a member. A guest's own circle turns amber instead, and grows to where this ring would be. */
export const LIT_RING = "ring-3 ring-primary ring-offset-2 ring-offset-background";

const MOST_FACES = 4;

const HEIGHT: Record<RoomFacesSize, string> = { large: "h-10", small: "h-9" };
const ALONE: Record<RoomFacesSize, string> = { large: "size-10 text-sm", small: "size-9 text-xs" };
const PILL: Record<RoomFacesSize, string> = { large: "h-10 px-1.5", small: "h-9 px-1" };
const IN_PILL: Record<RoomFacesSize, string> = { large: "size-7", small: "size-6.5" };

interface RoomFaceProps {
  face: PickFace;
  people: RoomPeople;
  className?: string;
  /** How a marked member is shown. A marked guest has their own circle lit instead. */
  markClass?: string;
}

export function RoomFace({ face, people, className, markClass = "z-10 ring-2 ring-primary" }: RoomFaceProps) {
  const person = people.active.find(({ id }) => id === face.participantId);
  if (!person) return null;
  return (
    <RoomParticipantAvatar
      id={person.id}
      person={person}
      size="md"
      lit={face.marked}
      className={cn(
        "relative animate-in duration-150 fade-in-0 zoom-in-75 motion-reduce:zoom-in-100",
        className,
        face.marked && !people.byId.get(person.id)?.isGuest && markClass,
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
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-full bg-foreground/10 text-foreground",
        className,
      )}
    >
      <Users className="size-5" />
    </span>
  );
}

interface RoomFacesProps {
  group: FaceGroup;
  people: RoomPeople;
  size: RoomFacesSize;
  chevron?: "down" | "up";
}

function FacePill({ group, people, size, chevron }: RoomFacesProps) {
  const { faces, everyone } = group;
  const shown = faces.length > MOST_FACES ? faces.slice(0, MOST_FACES - 1) : faces;
  const hidden = faces.length - shown.length;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "isolate flex shrink-0 items-center rounded-full bg-(--pill) [--pill:color-mix(in_oklab,var(--foreground)_12%,var(--card))]",
        PILL[size],
      )}
    >
      {faces.length === 0 && <EmptyFace className={IN_PILL[size]} />}
      {everyone ? (
        <span data-rest="" className="flex min-w-11 items-center justify-center text-foreground">
          <Users className="size-5" />
        </span>
      ) : (
        <span className="flex items-center -space-x-1">
          {shown.map((face, index) => (
            <span
              key={face.participantId}
              data-face={face.participantId}
              className="relative flex rounded-full bg-(--pill) ring-2 ring-(--pill)"
            >
              <RoomFace
                face={face}
                people={people}
                markClass="outline-2 -outline-offset-2 outline-primary"
                className={cn("text-2xs tracking-tight", IN_PILL[size], index < shown.length - 1 && "pr-1.5")}
              />
            </span>
          ))}
          {hidden > 0 && (
            <span data-rest="" className="pr-1.5 pl-2 text-xs font-bold text-foreground tabular-nums">
              +{hidden}
            </span>
          )}
        </span>
      )}
      {chevron && (
        <ChevronDown
          className={cn(
            "relative size-3 shrink-0 text-foreground/70 transition-transform duration-150 motion-reduce:transition-none",
            faces.length > 1 ? "-mx-0.5" : "ml-0.5",
            chevron === "up" && "rotate-180",
          )}
          strokeWidth={3}
        />
      )}
    </span>
  );
}

export function RoomFaces({ group, people, size, chevron }: RoomFacesProps) {
  const [first] = group.faces;
  if (group.faces.length > 1 || chevron)
    return <FacePill group={group} people={people} size={size} chevron={chevron} />;
  return (
    <span aria-hidden="true" className={cn("relative flex shrink-0", HEIGHT[size])}>
      <EmptyFace className={cn(ALONE[size], first && "scale-90")} />
      {first && (
        <span data-face={first.participantId} className="absolute inset-0 flex">
          <RoomFace face={first} people={people} className={ALONE[size]} />
        </span>
      )}
    </span>
  );
}
