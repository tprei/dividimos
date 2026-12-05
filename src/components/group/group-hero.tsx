"use client";

import { motion, useMotionValue, useReducedMotion, useTransform } from "framer-motion";
import { ArrowLeft, Camera, ImagePlus } from "lucide-react";
import Image from "next/image";
import { usePullProgress } from "@/components/shared/pull-reveal";
import { GroupAvatar } from "@/components/shared/group-avatar";
import { useAvatarPhoto, useGroupPhotoUrl } from "@/components/shared/use-avatar-photo";
import { Button } from "@/components/ui/button";
import { springs } from "@/lib/animations";
import { initialsOf } from "@/lib/people";
import { cn } from "@/lib/utils";
import type { GroupAvatar as GroupAvatarData } from "@/types/ledger";

export interface GroupHeroProps {
  groupId: string;
  name: string;
  avatar: GroupAvatarData | undefined;
  /** One line under the name, e.g. "6 membros · desde set. de 2026". */
  meta: string;
  onBack: () => void;
  /** Present only for people who may change the group photo. */
  onEditPhoto?: (anchor: HTMLElement) => void;
}

/** Shared-layout id tying the 32px header avatar to this hero. */
export const groupHeroLayoutId = (groupId: string) => `group-hero-${groupId}`;

const PHOTO_CHROME = "bg-black/65 text-white hover:bg-black/80 hover:text-white dark:hover:bg-black/80";
const BAND_CHROME = "border border-border bg-card/80 text-foreground hover:bg-card";

const chromeVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.16, delay: 0.1 } },
};

const bandVariants = {
  hidden: { opacity: 0, scaleY: 0.72 },
  visible: { opacity: 1, scaleY: 1, transition: springs.reveal },
};

const bandReducedVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.12 } },
};

/**
 * The group's header: a full-bleed photo with the name laid over it, or,
 * without a photo, a warm band carrying the emoji/initials large. Both keep
 * the same corners: back top-left, photo editor top-right, identity at the
 * bottom. The header avatar morphs into the photo (or the in-band avatar)
 * through the shared `groupHeroLayoutId`; a grabber at the top hints that a
 * pull goes back, and the pull itself stretches and dims the hero.
 */
export function GroupHero({ groupId, name, avatar, meta, onBack, onEditPhoto }: GroupHeroProps) {
  const reduced = useReducedMotion() ?? false;
  const hasPhoto = avatar?.kind === "photo";
  const groupPhoto = useGroupPhotoUrl(groupId, hasPhoto ? avatar.photoId : null);
  const photoUrl = groupPhoto.status === "ready" ? groupPhoto.url : null;
  const { photoState, photoClassName, attachPhoto, handleLoad, handleError } = useAvatarPhoto(photoUrl);
  const onPhoto = photoState === "loaded" || photoState === "cached";
  const identityClass = onPhoto ? "text-white" : "text-foreground";
  const glyph = avatar?.kind === "emoji" ? avatar.emoji : initialsOf(name);
  const chrome = cn("absolute top-3 z-10 size-11 rounded-full backdrop-blur-sm", onPhoto ? PHOTO_CHROME : BAND_CHROME);
  const morphId = reduced ? undefined : groupHeroLayoutId(groupId);

  const pull = usePullProgress();
  const resting = useMotionValue(0);
  const progress = pull ?? resting;
  const pullActive = pull !== null && !reduced;
  const stretch = useTransform(progress, (value) => 1 + Math.min(value, 1.2) * 0.06);
  const dim = useTransform(progress, (value) => Math.min(value, 1.2) * (onPhoto ? 0.22 : 0.08));

  const controls = (
    <motion.div variants={chromeVariants}>
      <Button variant="ghost" size="icon-lg" aria-label="Voltar" className={cn(chrome, "left-3")} onClick={onBack}>
        <ArrowLeft className="size-5" />
      </Button>
      {onEditPhoto && (
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label="Foto do grupo"
          className={cn(chrome, "right-3")}
          onClick={(event) => onEditPhoto(event.currentTarget)}
        >
          {onPhoto ? <Camera className="size-5" /> : <ImagePlus className="size-5" />}
        </Button>
      )}
    </motion.div>
  );

  const grabber = (
    <div aria-hidden="true" className="pointer-events-none absolute top-2 left-1/2 z-10 -translate-x-1/2">
      <span className={cn("block h-1 w-9 rounded-full", onPhoto ? "bg-white/60" : "bg-foreground/20")} />
    </div>
  );

  const dimOverlay = pullActive ? (
    <motion.div aria-hidden="true" style={{ opacity: dim }} className={cn("absolute inset-0", onPhoto ? "bg-black" : "bg-foreground")} />
  ) : null;

  return (
    <motion.section
      data-slot="group-hero"
      layoutId={hasPhoto ? morphId : undefined}
      transition={hasPhoto ? springs.reveal : undefined}
      variants={hasPhoto ? undefined : reduced ? bandReducedVariants : bandVariants}
      style={{ transformOrigin: "50% 0%" }}
      className={cn(
        "relative isolate w-full overflow-hidden bg-primary/10 md:rounded-3xl",
        hasPhoto ? "aspect-square min-h-52 max-h-[62svh]" : "h-52 rounded-b-3xl",
      )}
    >
      <motion.div
        aria-hidden="true"
        style={pullActive ? { scaleY: stretch, transformOrigin: "50% 0%" } : undefined}
        className="absolute inset-0 -z-10"
      >
        {hasPhoto ? (
          <>
            <div className="absolute inset-x-0 top-14 bottom-24 grid place-items-center">
              <GroupAvatar name={name} groupId={groupId} size="lg" />
            </div>
            {photoUrl !== null && photoState !== "error" && (
              <Image
                src={photoUrl}
                alt=""
                fill
                unoptimized
                loading="eager"
                sizes="(min-width: 768px) 672px, 100vw"
                className={photoClassName}
                ref={attachPhoto}
                onLoad={handleLoad}
                onError={handleError}
              />
            )}
          </>
        ) : (
          <>
            <div className="gradient-mesh absolute inset-0" />
            <span className="pointer-events-none absolute -top-6 right-10 rotate-[-8deg] text-[9rem] leading-none font-black tracking-tighter text-primary-text opacity-10 select-none">
              {glyph}
            </span>
          </>
        )}
      </motion.div>
      {dimOverlay}
      {grabber}
      {controls}
      <div className={cn(
        "absolute inset-x-0 bottom-0 flex items-end gap-3 px-4 pb-4",
        onPhoto && "bg-linear-to-t from-black/85 via-black/75 via-70% to-transparent pt-12",
      )}>
        {!hasPhoto && (
          <motion.div aria-hidden="true" layoutId={morphId} transition={springs.reveal}>
            <GroupAvatar name={name} avatar={avatar} groupId={groupId} size="lg" />
          </motion.div>
        )}
        <motion.div variants={chromeVariants} className="min-w-0 flex-1">
          <h1 dir="auto" className={cn("line-clamp-2 text-2xl leading-tight font-bold tracking-tight wrap-anywhere", identityClass)}>{name}</h1>
          <p className={cn("mt-0.5 truncate text-sm", onPhoto ? "text-white/90" : "text-foreground/75")}>{meta}</p>
        </motion.div>
      </div>
    </motion.section>
  );
}
