"use client";

import { useMotionValue, useTransform } from "framer-motion";
import { useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { haptics } from "@/shared/device/haptics";
import { REDUCED_MOTION_QUERY, useMediaQuery } from "@/shared/device/use-media-query";
import { formatBRL } from "@/shared/kernel/cents";
import { INTRO_TOTAL_CENTS } from "@/account/domain/intro-demo-expense";
import { createSceneRunner } from "./scene-motion";
import type { IntroSceneProps, IntroSceneStage } from "./scene-stage";
import {
  type PhonePose,
  PHONE_OFF,
  PHONE_REST,
  type ScanRun,
  readNodes,
  showResult,
  setPhone,
  clearResult,
  autoplay,
  rescan,
} from "./scan-scene-run";
import { ChoppMug, LimeWedge, Receipt, ItemsCard, Phone, FlyingChips } from "./scan-scene-parts";

export function ScanScene({ stage, onSettle, onBusy }: IntroSceneProps) {
  const still = useMediaQuery(REDUCED_MOTION_QUERY);
  const clipId = useId();
  const svgRef = useRef<SVGSVGElement>(null);
  const [firstFrame] = useState(() => stage !== "rest");
  const pose = useRef<PhonePose>(firstFrame ? PHONE_OFF : PHONE_REST);
  const previousStage = useRef<IntroSceneStage | null>(null);
  const [runner] = useState(createSceneRunner);
  const count = useMotionValue(firstFrame ? 0 : INTRO_TOTAL_CENTS);
  const totalText = useTransform(count, (cents) => formatBRL(Math.round(cents)));
  const settle = useEffectEvent(onSettle);

  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (svg === null) return;
    const from = previousStage.current;
    previousStage.current = stage;
    const run: ScanRun = { nodes: readNodes(svg), clock: runner.start(), count, pose };

    if (still || stage === "rest" || (stage === "play" && from === "rest")) {
      showResult(run);
      if (stage === "play") settle();
    } else if (stage === "ready") {
      setPhone(run, PHONE_OFF);
      clearResult(run);
    } else {
      void autoplay(run).then(settle);
    }
    return () => runner.stop();
  }, [stage, still, runner, count]);

  const handleTap = () => {
    haptics.tap();
    const svg = svgRef.current;
    if (still || svg === null) return;
    onBusy();
    void rescan({ nodes: readNodes(svg), clock: runner.start(), count, pose }).then(onSettle);
  };

  return (
    <svg
      ref={svgRef}
      viewBox="0 56 360 432"
      aria-hidden="true"
      onClick={handleTap}
      className="block size-full overflow-visible select-none"
    >
      <defs>
        <clipPath id={clipId}>
          <rect x="-6" y="60" width="372" height="424" rx="30" />
        </clipPath>
      </defs>
      <rect x="-6" y="60" width="372" height="424" rx="30" fill="var(--tint-1)" />
      <g clipPath={`url(#${clipId})`}>
        <circle cx="64" cy="128" r="94" fill="var(--primary)" opacity=".10" />
        <circle cx="318" cy="330" r="74" fill="var(--primary)" opacity=".07" />
        <circle cx="330" cy="70" r="6" fill="var(--primary)" opacity=".35" />
        <circle cx="178" cy="60" r="4" fill="var(--primary)" opacity=".3" />
      </g>

      <ChoppMug />
      <LimeWedge />
      <Receipt />
      <ItemsCard totalText={totalText} scanned={!firstFrame} />
      <Phone pose={firstFrame ? PHONE_OFF : PHONE_REST} />
      <FlyingChips />

      <rect
        data-part="flash"
        x="-40"
        y="-40"
        width="440"
        height="600"
        fill="var(--on-art-white)"
        pointerEvents="none"
        className="opacity-0"
      />
    </svg>
  );
}
