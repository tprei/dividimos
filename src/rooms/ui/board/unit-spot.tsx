import type { FaceGroup } from "@/rooms/domain/pick-rows";
import { RoomFaces, type RoomFacesSize } from "@/rooms/ui/board/room-faces";
import type { RoomPeople } from "@/rooms/ui/board/use-room-people";
import { cn } from "@/shared/ui/cn";

export type SpotTap =
  | { kind: "none" }
  | { kind: "pick"; held: boolean; onTap: () => void }
  | { kind: "group"; open: boolean; panelId: string; onTap: () => void };

interface UnitSpotProps {
  itemId: string;
  holders: FaceGroup;
  people: RoomPeople;
  size: RoomFacesSize;
  name: string;
  tap: SpotTap;
}

export function UnitSpot({ itemId, holders, people, size, name, tap }: UnitSpotProps) {
  const group = tap.kind === "group";
  const spot = {
    "data-spot": itemId,
    "data-holders": holders.faces.map((face) => face.participantId).join(" "),
    className: cn(
      "flex h-11 items-center justify-center rounded-full",
      group || holders.faces.length > 1 ? "px-0.75" : "px-1",
      size === "small" ? "min-w-11" : "min-w-12",
    ),
  };
  if (tap.kind === "none") {
    return (
      <span {...spot}>
        <RoomFaces group={holders} people={people} size={size} />
      </span>
    );
  }
  const button = {
    ...spot,
    type: "button" as const,
    "aria-label": name,
    onClick: tap.onTap,
    className: cn(spot.className, "relative z-10 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"),
  };
  if (tap.kind === "pick") {
    return (
      <button {...button} aria-pressed={tap.held}>
        <RoomFaces group={holders} people={people} size={size} />
      </button>
    );
  }
  return (
    <button
      {...button}
      data-open-group={tap.open ? "" : undefined}
      aria-expanded={tap.open}
      aria-controls={tap.open ? tap.panelId : undefined}
    >
      <span className={cn("flex rounded-full", tap.open && "ring-2 ring-foreground ring-offset-2 ring-offset-card")}>
        <RoomFaces group={holders} people={people} size={size} chevron={tap.open ? "up" : "down"} />
      </span>
    </button>
  );
}
