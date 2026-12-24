"use client";

import { useAnimate, type AnimationPlaybackControls } from "framer-motion";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { haptics } from "@/shared/device/haptics";
import { REDUCED_MOTION_QUERY, useMediaQuery } from "@/shared/device/use-media-query";
import {
  createOrbitAnimations,
  GROW_KEYFRAMES,
  type OrbitLayerName,
  type OrbitNodes,
  type OrbitRegister,
  type OrbitRegisterWrapper,
} from "./login-brand-orbit";
import { EASE_SPRING } from "./scene-motion";
import type { IntroSceneStage } from "./scene-stage";

const MAX_FRAME_MS = 64;
const BOOST_DECAY_PER_MS = 0.9975;
const GROW_BOOST = 6;
const TAP_BOOST = 10;
const GROW_SECONDS = 0.9;
const SPLIT_MS = 400;

function subscribeVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

function isDocumentVisible() {
  return document.visibilityState === "visible";
}

function isServerVisible() {
  return true;
}

export interface LoginBrandController {
  intro: boolean;
  splitTaps: number;
  scope: RefObject<HTMLDivElement | null>;
  rootRef: RefObject<HTMLDivElement | null>;
  markRef: RefObject<HTMLSpanElement | null>;
  register: OrbitRegister;
  registerWrapper: OrbitRegisterWrapper;
  handleWordmarkTap: () => void;
  handleMarkTap: () => void;
}

interface UseLoginBrandOptions {
  stage: IntroSceneStage;
}

export function useLoginBrand({ stage }: UseLoginBrandOptions): LoginBrandController {
  const still = useMediaQuery(REDUCED_MOTION_QUERY);
  const visible = useSyncExternalStore(subscribeVisibility, isDocumentVisible, isServerVisible);
  const [intro] = useState(() => stage === "play");
  const [splitTaps, setSplitTaps] = useState(0);
  const [scope, animateInScope] = useAnimate<HTMLDivElement>();
  const rootRef = useRef<HTMLDivElement>(null);
  const markRef = useRef<HTMLSpanElement>(null);
  const nodes = useRef<OrbitNodes>({ back: [], front: [] });
  const wrappers = useRef<Record<OrbitLayerName, HTMLDivElement | null>>({ back: null, front: null });
  const orbit = useRef<Animation[] | null>(null);
  const boost = useRef(0);
  const boostFrame = useRef<number | null>(null);
  const bump = useRef<AnimationPlaybackControls | null>(null);
  const previousStage = useRef<IntroSceneStage | null>(null);

  const register = useCallback((layer: OrbitLayerName, index: number, node: HTMLDivElement | null) => {
    nodes.current[layer][index] = node;
  }, []);

  const registerWrapper = useCallback((layer: OrbitLayerName, node: HTMLDivElement | null) => {
    wrappers.current[layer] = node;
  }, []);

  const setWrapperScale = useCallback((transform: string) => {
    if (wrappers.current.back) wrappers.current.back.style.transform = transform;
    if (wrappers.current.front) wrappers.current.front.style.transform = transform;
  }, []);

  const startBoostDecay = useCallback(() => {
    if (boostFrame.current !== null) return;
    let last = performance.now();
    const tick = (timestamp: number) => {
      const elapsed = Math.min(MAX_FRAME_MS, Math.max(0, timestamp - last));
      last = timestamp;
      boost.current *= Math.pow(BOOST_DECAY_PER_MS, elapsed);
      const settled = boost.current < 0.01;
      if (settled) boost.current = 0;
      for (const animation of orbit.current ?? []) animation.playbackRate = 1 + boost.current;
      boostFrame.current = settled ? null : requestAnimationFrame(tick);
    };
    boostFrame.current = requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    const from = previousStage.current;
    previousStage.current = stage;
    bump.current?.complete();

    if (still) {
      boost.current = 0;
      for (const animation of orbit.current ?? []) animation.cancel();
      orbit.current = null;
      setWrapperScale("scale(1)");
      return;
    }
    if (stage !== "play") {
      for (const animation of orbit.current ?? []) animation.pause();
      setWrapperScale(stage === "ready" ? "scale(0)" : "scale(1)");
      return;
    }
    if (from === "rest") return;

    setWrapperScale("scale(1)");
    const growBack = wrappers.current.back?.animate(GROW_KEYFRAMES, {
      duration: GROW_SECONDS * 1000,
      easing: "linear",
    });
    const growFront = wrappers.current.front?.animate(GROW_KEYFRAMES, {
      duration: GROW_SECONDS * 1000,
      easing: "linear",
    });
    boost.current = GROW_BOOST;
    startBoostDecay();
    return () => {
      growBack?.cancel();
      growFront?.cancel();
    };
  }, [stage, still, setWrapperScale, startBoostDecay]);

  const live = stage === "play" && !still && visible;

  useEffect(() => {
    const root = rootRef.current;
    if (!live || !root) return;

    if (orbit.current === null) orbit.current = createOrbitAnimations(nodes.current);
    for (const animation of orbit.current) animation.play();
    root.dataset.loop = "";
    return () => {
      for (const animation of orbit.current ?? []) animation.pause();
      delete root.dataset.loop;
    };
  }, [live]);

  useEffect(
    () => () => {
      if (boostFrame.current !== null) cancelAnimationFrame(boostFrame.current);
      boostFrame.current = null;
    },
    [],
  );

  useEffect(() => {
    if (splitTaps === 0) return;
    const timer = setTimeout(() => setSplitTaps(0), SPLIT_MS);
    return () => clearTimeout(timer);
  }, [splitTaps]);

  const handleWordmarkTap = () => {
    haptics.tap();
    if (still) return;
    setSplitTaps((taps) => taps + 1);
  };

  const handleMarkTap = () => {
    haptics.tap();
    if (still) return;
    setSplitTaps((taps) => taps + 1);
    boost.current = TAP_BOOST;
    startBoostDecay();
    const mark = markRef.current;
    if (!mark) return;
    bump.current?.stop();
    bump.current = animateInScope(
      mark,
      { scale: [1, 1.05, 1] },
      { duration: 0.46, times: [0, 0.3, 1], ease: EASE_SPRING },
    );
  };

  return {
    intro,
    splitTaps,
    scope,
    rootRef,
    markRef,
    register,
    registerWrapper,
    handleWordmarkTap,
    handleMarkTap,
  };
}
