"use client";

import { motion } from "framer-motion";
import type { FocusEvent, PointerEvent } from "react";
import { cn } from "@/shared/ui/cn";
import { IntroNav } from "./intro-nav";
import { INTRO_SLIDES, LOGIN_SLIDE_TITLE } from "./intro-slides";
import { LOGIN_INDEX, SLIDE_TITLES, STORY_COUNT, stageOf } from "./intro-carousel-model";
import { LoginSlide } from "./login-slide";
import { StorySlide } from "./story-slide";
import { useIntroCarousel } from "./use-intro-carousel";

interface IntroCarouselProps {
  playStory: boolean;
}

/**
 * Phones get one carousel whose last slide is the login. From `lg` up the story loops on the left
 * and the login stays on the right; the same login node is only moved by CSS, so nothing remounts.
 */
export function IntroCarousel({ playStory }: IntroCarouselProps) {
  const {
    still,
    split,
    index,
    phase,
    loginVisit,
    swiped,
    skipReady,
    announcement,
    rootRef,
    stageRef,
    navRef,
    loginRef,
    progress,
    trackX,
    loginX,
    swipe,
    autoAdvance,
    goTo,
    step,
  } = useIntroCarousel({ playStory });

  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.matches(":focus-visible")) autoAdvance.pause("focus");
  };

  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
      autoAdvance.resume("focus");
    }
  };

  const onStoryEnter = (event: PointerEvent<HTMLDivElement>) => {
    if (split && event.pointerType === "mouse") autoAdvance.pause("hover");
  };

  const onStoryLeave = (event: PointerEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    const stillOverStory =
      next instanceof Node && [stageRef.current, navRef.current].some((area) => area?.contains(next));
    if (!stillOverStory) autoAdvance.resume("hover");
  };

  const loginStage = split ? "play" : stageOf(LOGIN_INDEX, index, phase);

  return (
    <div
      ref={rootRef}
      className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)_auto] overflow-hidden lg:grid-cols-[58fr_42fr]"
      onPointerDownCapture={() => autoAdvance.pause("press")}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      <div
        ref={stageRef}
        {...swipe}
        onPointerEnter={onStoryEnter}
        onPointerLeave={onStoryLeave}
        onDragStart={(event) => event.preventDefault()}
        data-at-login={index === LOGIN_INDEX ? "" : undefined}
        className={cn(
          "relative min-h-0 touch-pan-y touch-pinch-zoom overflow-hidden select-none [grid-area:1/1]",
          phase.kind === "dragging" ? "cursor-grabbing" : "cursor-grab",
        )}
      >
        <motion.div
          key={split ? "split" : "phone"}
          className="flex h-full"
          style={{ x: split && index === LOGIN_INDEX ? undefined : trackX }}
        >
          {INTRO_SLIDES.map((slide, slideIndex) => (
            <StorySlide
              key={slide.title}
              slide={slide}
              slideIndex={slideIndex}
              slideCount={split ? STORY_COUNT : SLIDE_TITLES.length}
              current={slideIndex === index}
              stage={stageOf(slideIndex, index, phase)}
              progress={progress}
              still={still}
              autoAdvance={autoAdvance}
            />
          ))}
        </motion.div>
      </div>
      <motion.section
        ref={loginRef}
        {...(split ? {} : swipe)}
        role={split ? "region" : "group"}
        aria-roledescription={split ? undefined : "slide"}
        aria-label={split ? LOGIN_SLIDE_TITLE : `${LOGIN_INDEX + 1} de ${SLIDE_TITLES.length}`}
        inert={!split && index !== LOGIN_INDEX}
        style={{ x: split ? undefined : loginX }}
        className="min-h-0 min-w-0 [grid-area:1/1] lg:border-l lg:border-border lg:bg-surface/50 lg:[grid-area:1/2/3/3]"
      >
        <LoginSlide key={loginVisit} stage={loginStage} />
      </motion.section>
      <div ref={navRef} className="[grid-area:2/1]" onPointerEnter={onStoryEnter} onPointerLeave={onStoryLeave}>
        <IntroNav
          index={index}
          titles={SLIDE_TITLES}
          counting={autoAdvance.counting}
          cycle={autoAdvance.cycle}
          showSkip={playStory && skipReady && index !== LOGIN_INDEX}
          showCue={playStory && !swiped && index !== LOGIN_INDEX}
          onGoTo={goTo}
          onStep={step}
        />
      </div>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
