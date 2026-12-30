"use client";

import { motion } from "framer-motion";
import { useState, type FocusEvent } from "react";
import { INTRO_DEFAULT_SHARERS } from "@/account/domain/intro-demo-expense";
import { cn } from "@/shared/ui/cn";
import { IntroNav } from "./intro-nav";
import { INTRO_SLIDES, LOGIN_SLIDE_TITLE } from "./intro-slides";
import { LOGIN_INDEX, SLIDE_TITLES, STORY_COUNT } from "./intro-carousel-model";
import { LoginSlide } from "./login-slide";
import { StorySlide } from "./story-slide";
import { TableStory } from "./table-story";
import { useIntroCarousel } from "./use-intro-carousel";

interface IntroCarouselProps {
  playStory: boolean;
}

/**
 * The words slide, the table stays. On phones the last slide is the login, and the table leaves with
 * the swipe that brings it. From `lg` up the story loops on the left and the login stays on the right.
 */
export function IntroCarousel({ playStory }: IntroCarouselProps) {
  const {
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
    storyOpen,
    storyX,
    wordsX,
    loginX,
    swipe,
    autoAdvance,
    goTo,
    step,
  } = useIntroCarousel({ playStory });

  const [sharers, setSharers] = useState(INTRO_DEFAULT_SHARERS);

  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    if (event.target.matches(":focus-visible")) autoAdvance.pause("focus");
    else autoAdvance.resume("focus");
  };

  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
      autoAdvance.resume("focus");
    }
  };

  const atLogin = index === LOGIN_INDEX;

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
        onDragStart={(event) => event.preventDefault()}
        className={cn(
          "relative min-h-0 touch-pan-y touch-pinch-zoom overflow-hidden select-none [grid-area:1/1]",
          phase === "dragging" ? "cursor-grabbing" : "cursor-grab",
        )}
      >
        <motion.div className="flex h-full flex-col intro-landscape:flex-row" style={{ x: storyX }}>
          <div
            data-intro-scene=""
            className="relative z-1 min-h-0 flex-1 intro-landscape:h-full intro-landscape:basis-[52%]"
          >
            {storyOpen && (
              <TableStory
                step={INTRO_SLIDES[Math.min(index, STORY_COUNT - 1)].step}
                active={!atLogin && phase !== "dragging"}
                held={autoAdvance.held}
                sharers={sharers}
                onShare={setSharers}
                onSettle={autoAdvance.settle}
                onTakeOver={autoAdvance.hold}
                onReplay={autoAdvance.restart}
              />
            )}
          </div>
          <div className="flex-none overflow-hidden intro-landscape:grid intro-landscape:basis-[48%] intro-landscape:items-center">
            <motion.div className="flex" style={{ x: wordsX }}>
              {INTRO_SLIDES.map((slide, slideIndex) => (
                <StorySlide
                  key={slide.step}
                  slide={slide}
                  slideIndex={slideIndex}
                  slideCount={split ? STORY_COUNT : SLIDE_TITLES.length}
                  current={slideIndex === index}
                />
              ))}
            </motion.div>
          </div>
        </motion.div>
      </div>
      <motion.section
        ref={loginRef}
        {...(split ? {} : swipe)}
        role={split ? "region" : "group"}
        aria-roledescription={split ? undefined : "slide"}
        aria-label={split ? LOGIN_SLIDE_TITLE : `${LOGIN_INDEX + 1} de ${SLIDE_TITLES.length}`}
        inert={!split && !atLogin}
        style={{ x: split ? undefined : loginX }}
        className="min-h-0 min-w-0 [grid-area:1/1] lg:border-l lg:border-border lg:bg-background lg:[grid-area:1/2/3/3]"
      >
        <LoginSlide key={loginVisit} here={split || (atLogin && phase === "settled")} />
      </motion.section>
      <div ref={navRef} className="bg-background [grid-area:2/1]">
        <IntroNav
          index={index}
          titles={SLIDE_TITLES}
          counting={autoAdvance.counting}
          cycle={autoAdvance.cycle}
          showSkip={playStory && skipReady && !atLogin}
          showCue={playStory && !swiped && !atLogin}
          held={autoAdvance.held}
          onHold={autoAdvance.toggleHold}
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
