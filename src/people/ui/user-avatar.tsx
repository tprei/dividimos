"use client";

import Image from "next/image";
import { Bot, Info, UserPlus } from "lucide-react";
import { cn } from "@/shared/ui/cn";
import { avatarToneIndex, initialsOf } from "@/people/domain/display-name";
import { useAvatarPhoto } from "@/people/ui/use-avatar-photo";

interface UserAvatarProps {
  /** Sets the color, so the same person looks the same on every screen. */
  id: string;
  name: string;
  avatarUrl?: string | null;
  size?: AvatarSize;
  className?: string;
  priority?: boolean;
  isBot?: boolean;
  mark?: AvatarMark;
  standalone?: boolean;
}

export type AvatarMark = "joining" | "info";

export type AvatarSize = "xs" | "sm" | "md" | "lg";

export const JOINING_TEXT = "entra no grupo";

export const AVATAR_SIZE_CLASSES: Record<AvatarSize, string> = {
  xs: "h-6 w-6 text-2xs",
  sm: "h-8 w-8 text-xs",
  md: "h-11 w-11 text-sm",
  lg: "h-14 w-14 text-lg",
};

export const AVATAR_SIZE_PX: Record<AvatarSize, number> = {
  xs: 24,
  sm: 32,
  md: 44,
  lg: 56,
};

// Suppressed for size="xs": at 24px, a 10px badge leaves an unreadable ~6px glyph.
const badgeClasses: Record<"sm" | "md" | "lg", string> = {
  sm: "size-3",
  md: "size-3.5",
  lg: "size-4.5",
};

const markClasses: Record<"sm" | "md" | "lg", string> = {
  sm: "-top-1.5 -right-1.5",
  md: "-top-1 -right-1",
  lg: "-top-0.5 -right-0.5",
};

export function avatarStyle(id: string) {
  return {
    backgroundColor: `var(--avatar-tone-${avatarToneIndex(id)})`,
    color: "var(--avatar-foreground)",
  };
}

export function UserAvatar({
  id,
  name,
  avatarUrl,
  size = "md",
  className,
  priority,
  isBot,
  mark,
  standalone = false,
}: UserAvatarProps) {
  const { photoState, photoClassName, attachPhoto, handleLoad, handleError } = useAvatarPhoto(avatarUrl);
  const sizeClass = AVATAR_SIZE_CLASSES[size];
  const px = AVATAR_SIZE_PX[size];

  const photoUrl = avatarUrl && photoState !== "error" ? avatarUrl : undefined;

  const toneLayer = (
    <div
      aria-hidden="true"
      style={avatarStyle(id)}
      className={cn(
        "absolute inset-0 flex items-center justify-center rounded-full font-bold",
        photoState === "loading" && "animate-pulse motion-reduce:animate-none",
      )}
    >
      {initialsOf(name)}
    </div>
  );

  const avatar = photoUrl ? (
    <div
      className={cn("relative shrink-0 overflow-hidden rounded-full", sizeClass, className)}
      aria-hidden={standalone ? undefined : true}
    >
      {toneLayer}
      <Image
        src={photoUrl}
        fill
        alt={standalone ? name : ""}
        sizes={`${px}px`}
        priority={priority}
        ref={attachPhoto}
        onLoad={handleLoad}
        onError={handleError}
        className={photoClassName}
      />
    </div>
  ) : (
    <div
      role={standalone ? "img" : undefined}
      aria-label={standalone ? name : undefined}
      aria-hidden={standalone ? undefined : true}
      style={avatarStyle(id)}
      className={cn("flex shrink-0 items-center justify-center rounded-full font-bold", sizeClass, className)}
    >
      {initialsOf(name)}
    </div>
  );

  if (size === "xs" || (!isBot && !mark)) return avatar;

  return (
    <span className="relative flex shrink-0">
      {avatar}
      {isBot && (
        <Bot
          role="img"
          aria-label="Bot verificado"
          className={cn(
            "absolute -right-0.5 -bottom-0.5 rounded-full bg-primary p-0.5 text-primary-foreground",
            badgeClasses[size],
          )}
        />
      )}
      {mark && <PersonMark mark={mark} className={markClasses[size]} />}
    </span>
  );
}

function PersonMark({ mark, className }: { mark: AvatarMark; className: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("absolute flex size-4 items-center justify-center rounded-full bg-card", className)}
    >
      {mark === "info" ? (
        <Info className="size-4 text-primary-text" strokeWidth={2.5} />
      ) : (
        <UserPlus className="size-3 text-muted-foreground" strokeWidth={3} />
      )}
    </span>
  );
}
