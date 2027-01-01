"use client";

import Image from "next/image";
import { createContext, useContext, useMemo, type CSSProperties, type ReactNode } from "react";
import { animalsInGroup, guestLook, type GuestAnimal } from "@/people/domain/guest-look";
import { BROKEN_CIRCLE, linesIn, linesPath, type CirclePart } from "@/people/domain/broken-circle";
import { initialsOf } from "@/people/domain/display-name";
import { avatarStyle, AVATAR_SIZE_CLASSES, AVATAR_SIZE_PX, type AvatarSize } from "@/people/ui/user-avatar";
import { cn } from "@/shared/ui/cn";

const AnimalsContext = createContext<ReadonlyMap<string, GuestAnimal>>(new Map());

interface GuestAnimalsProps {
  /** Everybody in the room, in the order they came in. */
  seats: readonly { id: string }[];
  /** The guests of the group the bill goes to, once it is known. */
  groupGuests?: readonly { id: string }[];
  children: ReactNode;
}

const NOBODY: readonly { id: string }[] = [];

/** Tells the guests of a room apart, from each other and from those of the group. */
export function GuestAnimals({ seats, groupGuests = NOBODY, children }: GuestAnimalsProps) {
  const animals = useMemo(
    () =>
      animalsInGroup(
        seats.map(({ id }) => id),
        groupGuests.map(({ id }) => id),
      ),
    [seats, groupGuests],
  );
  return <AnimalsContext value={animals}>{children}</AnimalsContext>;
}

interface GuestAvatarProps {
  /** Chooses the animal and the color, so the same guest looks the same on every screen. */
  id: string;
  name: string;
  size?: AvatarSize;
  className?: string;
  standalone?: boolean;
  /** Turns the circle amber, where a member would get a ring. With a part, only the lines of that slice turn. */
  lit?: boolean | CirclePart;
}

const CIRCLE: Record<AvatarSize, { lines: readonly CirclePart[]; width: number; faceClass: string }> = {
  xs: { lines: BROKEN_CIRCLE.small, width: 1.5, faceClass: "inset-[10%]" },
  sm: { lines: BROKEN_CIRCLE.small, width: 1.8, faceClass: "inset-[9%]" },
  md: { lines: BROKEN_CIRCLE.large, width: 2, faceClass: "inset-[8%]" },
  lg: { lines: BROKEN_CIRCLE.large, width: 2.2, faceClass: "inset-[7%]" },
};

const WHOLE_CIRCLE: CirclePart = { startDegrees: 0, sweepDegrees: 360 };

/** The broken circle alone, for a drawing that is already an SVG. */
export function BrokenCircle({ size, lit = false }: { size: AvatarSize; lit?: boolean | CirclePart }) {
  const px = AVATAR_SIZE_PX[size];
  const { lines, width } = CIRCLE[size];
  const amber = lit === false ? new Set() : linesIn(lines, lit === true ? WHOLE_CIRCLE : lit);
  const parts = [
    { className: "stroke-muted-foreground", drawn: lines.filter((line) => !amber.has(line)) },
    { className: "stroke-primary", drawn: lines.filter((line) => amber.has(line)) },
  ];
  return parts.map(
    ({ className, drawn }) =>
      drawn.length > 0 && (
        <path
          key={className}
          d={linesPath(drawn, px, width)}
          fill="none"
          strokeWidth={width}
          strokeLinecap="round"
          className={className}
        />
      ),
  );
}

/** Only guests have a broken circle. It is what tells them from members on every screen. */
function GuestCircle({
  name,
  size = "md",
  className,
  standalone = false,
  lit = false,
  faceStyle,
  children,
}: Omit<GuestAvatarProps, "id"> & { faceStyle: CSSProperties; children: ReactNode }) {
  const px = AVATAR_SIZE_PX[size];
  return (
    <span
      role={standalone ? "img" : undefined}
      aria-label={standalone ? name : undefined}
      aria-hidden={standalone ? undefined : true}
      className={cn("relative block shrink-0 rounded-full", AVATAR_SIZE_CLASSES[size], className)}
    >
      <span
        style={faceStyle}
        className={cn(
          "absolute flex items-center justify-center overflow-hidden rounded-full font-bold",
          CIRCLE[size].faceClass,
        )}
      >
        {children}
      </span>
      <svg aria-hidden="true" viewBox={`0 0 ${px} ${px}`} className="absolute inset-0 size-full">
        <BrokenCircle size={size} lit={lit} />
      </svg>
    </span>
  );
}

export function GuestAvatar({ id, size = "md", ...circle }: GuestAvatarProps) {
  const roomAnimal = useContext(AnimalsContext).get(id);
  const { animal, tone } = guestLook(id);
  return (
    <GuestCircle {...circle} size={size} faceStyle={{ backgroundColor: `var(--avatar-tone-${tone})` }}>
      <Image
        src={`/guest-animals/${roomAnimal ?? animal}.svg`}
        alt=""
        width={AVATAR_SIZE_PX[size]}
        height={AVATAR_SIZE_PX[size]}
        unoptimized
        draggable={false}
        className="size-full"
      />
    </GuestCircle>
  );
}

/** For a guest whose animal is not known where they are drawn. */
export function GuestInitials({ id, ...circle }: GuestAvatarProps) {
  return (
    <GuestCircle {...circle} faceStyle={avatarStyle(id)}>
      {initialsOf(circle.name)}
    </GuestCircle>
  );
}
