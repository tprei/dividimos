"use client";

import Image from "next/image";
import { initialsOf } from "@/people/domain/display-name";
import { cn } from "@/shared/ui/cn";
import type { GroupAvatar as GroupAvatarData } from "@/groups/domain/group";
import { useGroupPhotoUrl } from "./use-group-photo";
import { useAvatarPhoto } from "@/people/ui/use-avatar-photo";

const sizeClasses = {
  sm: "size-8 text-base",
  md: "size-11 text-xl",
  lg: "size-14 text-2xl",
  xl: "size-22 text-4xl",
} as const;

const sizePixels = { sm: 32, md: 44, lg: 56, xl: 88 } as const;
type GroupAvatarSize = keyof typeof sizeClasses;

function GroupInitials({ name, size }: { name: string; size: GroupAvatarSize }) {
  return (
    <div
      role="img"
      aria-label={name}
      className={cn(
        "flex shrink-0 items-center justify-center rounded-group-mark border border-primary/25 bg-primary/15 font-bold text-primary-text",
        sizeClasses[size],
      )}
    >
      {initialsOf(name)}
    </div>
  );
}

function PhotoAvatar({
  name,
  groupId,
  photoId,
  size,
  eager,
}: {
  name: string;
  groupId: string;
  photoId: string;
  size: GroupAvatarSize;
  eager: boolean;
}) {
  const groupPhoto = useGroupPhotoUrl(groupId, photoId);
  return (
    <GroupAvatarImage
      name={name}
      src={groupPhoto.status === "ready" ? groupPhoto.url : null}
      size={size}
      eager={eager}
    />
  );
}

export function GroupAvatarImage({
  name,
  src,
  size = "md",
  eager = false,
}: {
  name: string;
  src: string | null;
  size?: GroupAvatarSize;
  eager?: boolean;
}) {
  const { photoState, photoClassName, attachPhoto, handleLoad, handleError } = useAvatarPhoto(src);
  const hasImage = src !== null && photoState !== "error";

  return (
    <div className={cn("relative shrink-0 overflow-hidden rounded-group-mark", sizeClasses[size])}>
      <div
        role={hasImage ? undefined : "img"}
        aria-label={hasImage ? undefined : name}
        aria-hidden={hasImage || undefined}
        className="absolute inset-0 flex items-center justify-center rounded-group-mark border border-primary/25 bg-primary/15 font-bold text-primary-text"
      >
        {initialsOf(name)}
      </div>
      {hasImage && (
        <Image
          src={src}
          alt={name}
          fill
          unoptimized
          loading={eager ? "eager" : undefined}
          sizes={`${sizePixels[size]}px`}
          className={photoClassName}
          ref={attachPhoto}
          onLoad={handleLoad}
          onError={handleError}
        />
      )}
    </div>
  );
}

export function GroupAvatar({
  name,
  avatar,
  groupId,
  size = "md",
  eager = false,
}: {
  name: string;
  avatar?: GroupAvatarData;
  groupId: string;
  size?: GroupAvatarSize;
  /** Header avatars are always on screen and may be a morph's source. */
  eager?: boolean;
}) {
  if (avatar?.kind === "emoji") {
    return (
      <div
        aria-label={name}
        className={cn(
          "flex shrink-0 items-center justify-center rounded-group-mark bg-primary/15 text-primary-text",
          sizeClasses[size],
        )}
        role="img"
      >
        {avatar.emoji}
      </div>
    );
  }

  if (avatar?.kind === "photo") {
    return (
      <PhotoAvatar
        key={avatar.photoId}
        name={name}
        groupId={groupId}
        photoId={avatar.photoId}
        size={size}
        eager={eager}
      />
    );
  }

  return <GroupInitials name={name} size={size} />;
}
