"use client";

import { animate, useMotionValue, type AnimationPlaybackControls } from "framer-motion";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { haptics } from "@/shared/device/haptics";
import { REDUCED_MOTION_QUERY, useMediaQuery } from "@/shared/device/use-media-query";
import { INTRO_SEEN_COOKIE } from "@/account/domain/intro-visit";
import { type CarouselPhase, LOGIN_INDEX, SLIDE_TITLES, STORY_COUNT } from "./intro-carousel-model";
import { useAutoAdvance, type AutoAdvance } from "./use-auto-advance";
import { useIntroKeys } from "./use-intro-keys";
import { useIntroSwipe, type IntroSwipeHandlers } from "./use-intro-swipe";
import { useIntroTrack, type IntroTrack } from "./use-intro-track";

/** Matches Tailwind's `lg` breakpoint, which lays the story and the login side by side. */
const SPLIT_QUERY = "(min-width: 64rem)";
const SNAP_SECONDS = 0.38;
const SNAP_EASE = [0.22, 1, 0.36, 1] as const;
const SKIP_DELAY_MS = 1000;
const SEEN_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

function markIntroSeen() {
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${INTRO_SEEN_COOKIE}=1; Max-Age=${SEEN_MAX_AGE_SECONDS}; Path=/; SameSite=Lax${secure}`;
}

interface UseIntroCarouselOptions {
  playStory: boolean;
}

export interface IntroCarouselController extends IntroTrack {
  split: boolean;
  index: number;
  phase: CarouselPhase;
  loginVisit: number;
  swiped: boolean;
  skipReady: boolean;
  announcement: string;
  rootRef: RefObject<HTMLDivElement | null>;
  stageRef: RefObject<HTMLDivElement | null>;
  navRef: RefObject<HTMLDivElement | null>;
  loginRef: RefObject<HTMLElement | null>;
  swipe: IntroSwipeHandlers;
  autoAdvance: AutoAdvance;
  goTo: (target: number) => void;
  step: (direction: 1 | -1) => void;
}

export function useIntroCarousel({ playStory }: UseIntroCarouselOptions): IntroCarouselController {
  const still = useMediaQuery(REDUCED_MOTION_QUERY);
  const split = useMediaQuery(SPLIT_QUERY);
  const [index, setIndex] = useState(playStory ? 0 : LOGIN_INDEX);
  const [phase, setPhase] = useState<CarouselPhase>("settled");
  // Seeded with the server's answer, so a client-side mount on a wide screen still leaves the login index.
  const [trackedSplit, setTrackedSplit] = useState(false);
  const [cameFromLogin, setCameFromLogin] = useState(false);
  const [loginVisit, setLoginVisit] = useState(0);
  const [swiped, setSwiped] = useState(false);
  const [skipReady, setSkipReady] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLDivElement>(null);
  const loginRef = useRef<HTMLElement>(null);
  const snap = useRef<AnimationPlaybackControls | null>(null);
  const focusLoginOnSettle = useRef(false);
  const progress = useMotionValue(index);
  const track = useIntroTrack({ progress, split, index, phase });

  if (trackedSplit !== split) {
    setTrackedSplit(split);
    setPhase("settled");
    if (split) {
      setCameFromLogin(index === LOGIN_INDEX);
      if (index === LOGIN_INDEX) setIndex(0);
    } else if (cameFromLogin) {
      setIndex(LOGIN_INDEX);
    }
  }

  const lastIndex = split ? STORY_COUNT - 1 : LOGIN_INDEX;

  const settleAt = (target: number, kind: "moving" | "returning") => {
    snap.current?.stop();
    snap.current = null;
    if (still) {
      progress.set(target);
      setPhase("settled");
      return;
    }
    setPhase(kind);
    const controls = animate(progress, target, { duration: SNAP_SECONDS, ease: SNAP_EASE });
    snap.current = controls;
    void controls.finished.then(() => {
      if (snap.current !== controls) return;
      snap.current = null;
      setPhase("settled");
    });
  };

  const goTo = (target: number) => {
    const next = Math.min(lastIndex, Math.max(0, target));
    if (next === index) {
      if (phase !== "settled") settleAt(next, "returning");
      return;
    }
    if (index === LOGIN_INDEX) setLoginVisit((visit) => visit + 1);
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && stageRef.current?.contains(focused)) {
      focused.blur();
      autoAdvance.resume("focus");
    }
    if (index === LOGIN_INDEX) autoAdvance.resume("focus");
    focusLoginOnSettle.current =
      next === LOGIN_INDEX && navRef.current !== null && navRef.current.contains(document.activeElement);
    setIndex(next);
    setAnnouncement(`Slide ${next + 1} de ${split ? STORY_COUNT : SLIDE_TITLES.length}: ${SLIDE_TITLES[next]}`);
    settleAt(next, "moving");
  };

  const step = (direction: 1 | -1) => {
    if (split) goTo((index + direction + STORY_COUNT) % STORY_COUNT);
    else goTo(index + direction);
  };

  const autoAdvance = useAutoAdvance({
    enabled: !still && (split || index < LOGIN_INDEX),
    slide: index,
    onAdvance: () => step(1),
  });

  const swipe = useIntroSwipe({
    stageRef,
    progress,
    index,
    lastIndex,
    onDragStart: () => {
      snap.current?.stop();
      snap.current = null;
      setPhase("dragging");
    },
    onRelease: (target) => {
      setSwiped(true);
      if (target !== index) {
        haptics.tap();
        goTo(target);
        return;
      }
      settleAt(index, "returning");
    },
  });

  const syncedSplit = useRef<boolean | null>(null);
  useLayoutEffect(() => {
    if (syncedSplit.current === split) return;
    syncedSplit.current = split;
    snap.current?.stop();
    snap.current = null;
    progress.set(index);
  }, [split, index, progress]);

  const { resume } = autoAdvance;
  useEffect(() => {
    if (split) markIntroSeen();
    else resume("held");
  }, [split, resume]);

  useEffect(() => {
    if (!playStory) return;
    const timer = window.setTimeout(() => setSkipReady(true), SKIP_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [playStory]);

  useEffect(() => {
    if (index === LOGIN_INDEX) markIntroSeen();
  }, [index]);

  useEffect(() => {
    const stopSnap = () => snap.current?.stop();
    return stopSnap;
  }, []);

  useEffect(() => {
    if (phase !== "settled" || index !== LOGIN_INDEX || !focusLoginOnSettle.current) return;
    focusLoginOnSettle.current = false;
    rootRef.current
      ?.querySelector<HTMLButtonElement>("[data-apple-sign-in], [data-google-sign-in]")
      ?.focus({ preventScroll: true });
  }, [phase, index]);

  useIntroKeys({ step, resume, loginRef });

  return {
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
    ...track,
    swipe,
    autoAdvance,
    goTo,
    step,
  };
}
