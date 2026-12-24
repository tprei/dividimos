"use client";

import { motion, useMotionValue, useReducedMotion, useTransform } from "framer-motion";
import { ArrowLeft, Bot } from "lucide-react";
import { initialsOf } from "@/people/domain/display-name";
import type { Person } from "@/people/domain/person";
import { UserAvatar } from "@/people/ui/user-avatar";
import { springs } from "@/shared/ui/animations";
import { Chip } from "@/shared/ui/chip";
import { HeroChromeButton } from "@/shared/ui/hero-chrome-button";
import { IdentityWatermark } from "@/shared/ui/identity-watermark";
import { usePullProgress } from "@/shared/ui/pull-reveal";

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

export function PersonHero({
  person,
  displayName,
  onBack,
  layoutId,
}: {
  person: Person;
  displayName: string;
  onBack: () => void;
  layoutId: string | undefined;
}) {
  const reduced = useReducedMotion() ?? false;
  const pull = usePullProgress();
  const resting = useMotionValue(0);
  const progress = pull ?? resting;
  const pullActive = pull !== null && !reduced;
  const stretch = useTransform(progress, (value) => 1 + Math.min(value, 1.2) * 0.06);
  const dim = useTransform(progress, (value) => Math.min(value, 1.2) * 0.08);

  return (
    <motion.section
      data-slot="person-hero"
      variants={reduced ? bandReducedVariants : bandVariants}
      className="relative isolate h-56 w-full overflow-hidden rounded-b-3xl bg-primary/10 origin-top md:rounded-3xl"
    >
      <motion.div
        aria-hidden="true"
        style={pullActive ? { scaleY: stretch } : undefined}
        className="absolute inset-0 -z-10 origin-top"
      >
        <div className="gradient-mesh absolute inset-0" />
        <IdentityWatermark>{initialsOf(displayName)}</IdentityWatermark>
      </motion.div>
      {pullActive && (
        <motion.div aria-hidden="true" style={{ opacity: dim }} className="absolute inset-0 bg-foreground" />
      )}
      {pull !== null && (
        <div aria-hidden="true" className="pointer-events-none absolute top-2 left-1/2 z-10 -translate-x-1/2">
          <span className="block h-1 w-9 rounded-full bg-foreground/20" />
        </div>
      )}
      <motion.div variants={chromeVariants}>
        <HeroChromeButton label="Voltar" align="left" onClick={onBack}>
          <ArrowLeft className="size-5" />
        </HeroChromeButton>
      </motion.div>
      <div className="absolute inset-x-0 bottom-0 flex items-end gap-4 px-4 pb-4">
        <motion.div
          layoutId={reduced ? undefined : layoutId}
          transition={springs.reveal}
          className="shrink-0 avatar-circle"
        >
          <UserAvatar
            id={person.id}
            name={displayName}
            avatarUrl={person.avatarUrl}
            isBot={person.isBot}
            size="lg"
            priority
            className="size-20 text-2xl ring-4 ring-background"
          />
        </motion.div>
        <motion.div variants={chromeVariants} className="min-w-0 flex-1 pb-1">
          <h1 className="line-clamp-2 text-2xl leading-tight font-bold tracking-tight break-words">{displayName}</h1>
          <p title={`@${person.handle}`} className="mt-0.5 truncate text-sm text-foreground/75">
            @{person.handle}
          </p>
          {person.isBot && (
            <Chip tone="primary" className="mt-2">
              <Bot />
              Bot verificado
            </Chip>
          )}
        </motion.div>
      </div>
    </motion.section>
  );
}
