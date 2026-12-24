"use client";

import { motion, useMotionValue, useReducedMotion, useTransform } from "framer-motion";
import { ArrowLeft, Bot } from "lucide-react";
import type { ReactNode } from "react";
import type { Person } from "@/people/domain/person";
import { UserAvatar } from "@/people/ui/user-avatar";
import { springs } from "@/shared/ui/animations";
import { Chip } from "@/shared/ui/chip";
import { cn } from "@/shared/ui/cn";
import { HeroChromeButton } from "@/shared/ui/hero-chrome-button";
import { usePullProgress } from "@/shared/ui/pull-reveal";
import { FaceScenery } from "@/shared/ui/scenery/face-scenery";

const chromeVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.16, delay: 0.1 } },
};

const sceneVariants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.2 } },
};

export interface PersonHeroProps {
  person: Person;
  displayName: string;
  tall: boolean;
  onBack: () => void;
  layoutId?: string;
  menu: ReactNode;
}

export function PersonHero({ person, displayName, tall, onBack, layoutId, menu }: PersonHeroProps) {
  const reduced = useReducedMotion() ?? false;
  const pull = usePullProgress();
  const resting = useMotionValue(0);
  const progress = pull ?? resting;
  const pullActive = pull !== null && !reduced;
  const stretch = useTransform(progress, (value) => 1 + Math.min(value, 1.2) * 0.06);
  const dim = useTransform(progress, (value) => Math.min(value, 1.2) * 0.08);

  return (
    <section data-slot="person-hero" className="relative">
      <div className={cn("relative isolate overflow-hidden md:rounded-3xl", "compact:h-40", tall ? "h-90" : "h-64")}>
        <motion.div
          variants={sceneVariants}
          style={pullActive ? { scale: stretch } : undefined}
          className="absolute inset-0 origin-top"
        >
          <FaceScenery className="h-full">
            <motion.div
              layoutId={reduced ? undefined : layoutId}
              transition={springs.reveal}
              className="avatar-circle"
            >
              <UserAvatar
                id={person.id}
                name={displayName}
                avatarUrl={person.avatarUrl}
                isBot={person.isBot}
                size="lg"
                priority
                className="size-22 text-3xl ring-4 ring-card"
              />
            </motion.div>
          </FaceScenery>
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
          {menu}
        </motion.div>
      </div>
      <motion.div variants={chromeVariants} className="px-4 pt-1 text-center">
        <h1 className="line-clamp-2 text-2xl leading-8 font-bold tracking-tight break-words">{displayName}</h1>
        <p title={`@${person.handle}`} className="truncate text-sm text-muted-foreground">
          @{person.handle}
        </p>
        {person.isBot && (
          <Chip tone="primary" className="mt-2">
            <Bot />
            Bot verificado
          </Chip>
        )}
      </motion.div>
    </section>
  );
}
