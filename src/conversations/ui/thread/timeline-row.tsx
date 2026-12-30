"use client";

import type { ReactNode } from "react";
import type { GroupPerson } from "@/groups/domain/event-names";
import { GroupPersonAvatar } from "@/settlements/ui/balances/group-person-avatar";
import { haptics } from "@/shared/device/haptics";
import { clockTime, dayLabel } from "@/shared/kernel/dates";
import { cn } from "@/shared/ui/cn";

const GRID = "grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-2";
const RING = "ring-4 ring-background";

/** The time in the gutter, over everything that happened then. */
export function TimelineMark({ at, startsDay }: { at: string; startsDay: boolean }) {
  return (
    <p className={cn(GRID, "relative items-baseline pt-4 pb-2")}>
      <time
        dateTime={at}
        className="bg-background py-0.5 text-center text-xs font-semibold tabular-nums text-muted-foreground"
      >
        {clockTime(at)}
      </time>
      {startsDay && <span className="text-sm font-semibold">{dayLabel(new Date(at), new Date())}</span>}
    </p>
  );
}

interface TimelineRowProps {
  /** Whoever did it. Several stand behind each other. None leaves the line running through. */
  people: readonly GroupPerson[];
  viewerId: string;
  align?: "start" | "center";
  onOpenPerson?: (userId: string) => void;
  children: ReactNode;
}

export function TimelineRow({ people, viewerId, align = "center", onOpenPerson, children }: TimelineRowProps) {
  const [front, behind] = people;
  const opens = onOpenPerson && front && people.length === 1 && !front.isGuest && front.id !== viewerId;
  return (
    <div className={cn(GRID, "relative", align === "center" ? "items-center" : "items-start")}>
      <div className="flex justify-center">
        {behind && (
          <span aria-hidden="true" className="flex -space-x-2">
            <GroupPersonAvatar person={behind} size="xs" className={RING} />
            <GroupPersonAvatar person={front} size="xs" className={RING} />
          </span>
        )}
        {front && !behind && opens && (
          <button
            type="button"
            aria-label={`Ver perfil de ${front.name}`}
            onClick={() => {
              haptics.tap();
              onOpenPerson(front.id);
            }}
            className="-m-1.5 flex size-11 shrink-0 items-center justify-center rounded-full outline-none focus-visible:*:ring-ring motion-safe:transition-transform motion-safe:active:scale-[0.92]"
          >
            <GroupPersonAvatar person={front} className={RING} />
          </button>
        )}
        {front && !behind && !opens && (
          <span aria-hidden="true">
            <GroupPersonAvatar person={front} className={RING} />
          </span>
        )}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
