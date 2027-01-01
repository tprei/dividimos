"use client";

import Image from "next/image";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { distinctAnimals, guestLook, type GuestAnimal } from "@/people/domain/guest-look";
import { AVATAR_SIZE_CLASSES, AVATAR_SIZE_PX, type AvatarSize } from "@/people/ui/user-avatar";
import { cn } from "@/shared/ui/cn";

const AnimalsContext = createContext<ReadonlyMap<string, GuestAnimal>>(new Map());

/** Tells the guests of a room apart. Takes everybody in it, in the order they came in. */
export function GuestAnimals({ seats, children }: { seats: readonly { id: string }[]; children: ReactNode }) {
  const animals = useMemo(() => distinctAnimals(seats.map(({ id }) => id)), [seats]);
  return <AnimalsContext value={animals}>{children}</AnimalsContext>;
}

interface GuestAvatarProps {
  /** Chooses the animal and the color, so the same guest looks the same on every screen. */
  id: string;
  name: string;
  size?: AvatarSize;
  className?: string;
  standalone?: boolean;
}

export function GuestAvatar({ id, name, size = "md", className, standalone = false }: GuestAvatarProps) {
  const roomAnimal = useContext(AnimalsContext).get(id);
  const { animal, tone } = guestLook(id);
  return (
    <span
      role={standalone ? "img" : undefined}
      aria-label={standalone ? name : undefined}
      aria-hidden={standalone ? undefined : true}
      style={{ backgroundColor: `var(--avatar-tone-${tone})` }}
      className={cn("block shrink-0 overflow-hidden rounded-full", AVATAR_SIZE_CLASSES[size], className)}
    >
      <Image
        src={`/guest-animals/${roomAnimal ?? animal}.svg`}
        alt=""
        width={AVATAR_SIZE_PX[size]}
        height={AVATAR_SIZE_PX[size]}
        unoptimized
        draggable={false}
        className="size-full"
      />
    </span>
  );
}
