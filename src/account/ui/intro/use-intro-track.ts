"use client";

import { useMotionValueEvent, useTransform, type MotionValue } from "framer-motion";
import { useState } from "react";
import { LOGIN_INDEX, STORY_COUNT, type CarouselPhase } from "./intro-carousel-model";

const LAST_STORY = STORY_COUNT - 1;

interface UseIntroTrackOptions {
  progress: MotionValue<number>;
  split: boolean;
  index: number;
  phase: CarouselPhase;
}

export interface IntroTrack {
  /** False once the login covers the table, so a returning visitor never downloads the story. */
  storyOpen: boolean;
  storyX: MotionValue<string>;
  wordsX: MotionValue<string>;
  loginX: MotionValue<string>;
}

/** Where the table, the words and the login sit for a position along the slides. */
export function useIntroTrack({ progress, split, index, phase }: UseIntroTrackOptions): IntroTrack {
  const [peeking, setPeeking] = useState(false);
  const storyX = useTransform(progress, (position) => `${-Math.max(0, position - LAST_STORY) * 100}%`);
  const wordsX = useTransform(progress, (position) => `${-Math.min(position, LAST_STORY) * 100}%`);
  const loginX = useTransform(progress, (position) => `${(LOGIN_INDEX - position) * 100}%`);

  const atRest = index === LOGIN_INDEX && phase === "settled";
  if (atRest && peeking) setPeeking(false);
  useMotionValueEvent(progress, "change", (position) => {
    if (index === LOGIN_INDEX && position < LOGIN_INDEX) setPeeking(true);
  });

  const storyOpen = split || index !== LOGIN_INDEX || phase === "moving" || (peeking && !atRest);
  return { storyOpen, storyX, wordsX, loginX };
}
