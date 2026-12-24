"use client";

import { motion, useTransform, type MotionValue } from "framer-motion";
import { cn } from "@/shared/ui/cn";
import type { IntroSlide } from "./intro-slides";
import styles from "./intro-carousel.module.css";
import type { IntroSceneStage } from "./scene-stage";
import type { AutoAdvance } from "./use-auto-advance";

const SCENE_PARALLAX_PERCENT = -10;
const COPY_PARALLAX_PERCENT = 22;

interface StorySlideProps {
  slide: IntroSlide;
  slideIndex: number;
  slideCount: number;
  current: boolean;
  stage: IntroSceneStage;
  progress: MotionValue<number>;
  still: boolean;
  autoAdvance: AutoAdvance;
}

export function StorySlide({ slide, slideIndex, slideCount, current, stage, progress, still, autoAdvance }: StorySlideProps) {
  const offset = useTransform(progress, (position) => {
    const distance = slideIndex - position;
    return still || Math.abs(distance) >= 1.02 ? 0 : distance;
  });
  const sceneX = useTransform(offset, (distance) => `${distance * SCENE_PARALLAX_PERCENT}%`);
  const copyX = useTransform(offset, (distance) => `${distance * COPY_PARALLAX_PERCENT}%`);
  const { Scene } = slide;

  return (
    <section
      role="group"
      aria-roledescription="slide"
      aria-label={`${slideIndex + 1} de ${slideCount}`}
      inert={!current}
      onContextMenu={(event) => event.preventDefault()}
      className="flex h-full w-full shrink-0 flex-col overflow-hidden px-5.5 pt-3.5 [contain:layout_style_paint] intro-tiny:pt-2 intro-landscape:flex-row intro-landscape:items-center intro-landscape:gap-5 intro-landscape:px-7 intro-landscape:pt-2 lg:px-16 lg:pt-11"
    >
      <motion.div
        data-intro-scene=""
        className="flex min-h-0 flex-1 items-center justify-center intro-landscape:h-full intro-landscape:basis-[52%]"
        style={{ x: sceneX }}
      >
        <Scene stage={stage} onSettle={autoAdvance.settle} onBusy={autoAdvance.busy} />
      </motion.div>
      <motion.div
        className="flex-none px-1.5 pt-1.5 pb-2.5 text-center intro-tiny:pb-1 intro-landscape:basis-[48%] intro-landscape:text-left lg:pt-4.5"
        style={{ x: copyX }}
      >
        <h2
          className={cn(
            styles.storyTitle,
            "text-auth-story-title font-black text-balance intro-short:text-auth-story-title-short intro-tiny:text-auth-story-title-tiny lg:text-auth-story-title-wide",
          )}
        >
          {slide.title}
        </h2>
        <p
          className={cn(
            styles.storyBody,
            "mx-auto mt-2 max-w-[32ch] text-base text-pretty text-muted-foreground intro-short:mt-1.5 intro-short:text-body-compact intro-tiny:text-auth-story-body-tiny intro-landscape:ml-0 lg:max-w-[40ch] lg:text-body-emphasis",
          )}
        >
          {slide.support}
        </p>
      </motion.div>
    </section>
  );
}
