"use client";

import type { AnimationPlaybackControls } from "framer-motion";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { haptics } from "@/shared/device/haptics";
import { REDUCED_MOTION_QUERY, useMediaQuery } from "@/shared/device/use-media-query";
import { formatBRL } from "@/shared/kernel/cents";
import {
  INTRO_DEFAULT_SHARERS,
  INTRO_ITEMS,
  INTRO_PEOPLE,
  splitIntroBill,
  type IntroItem,
  type IntroPerson,
  type IntroSharers,
  type IntroSplit,
} from "@/account/domain/intro-demo-expense";
import { SceneAvatar } from "./scene-avatar";
import { scenePart } from "./scene-dom";
import { createSceneRunner, popIn, wiggle } from "./scene-motion";
import type { IntroSceneProps, IntroSceneStage } from "./scene-stage";
import {
  type SplitState,
  replayState,
  stateForStage,
  hideHops,
  type HopStep,
  withSharers,
  autoplay,
  TOTAL_COUNT_MS,
  toggled,
  cycled,
  sameSharers,
  HOP_STEPS,
} from "./split-scene-run";
import { ResetChip, ItemChip, TrayCard } from "./split-scene-parts";

export function SplitScene({ stage, onSettle, onBusy }: IntroSceneProps) {
  const still = useMediaQuery(REDUCED_MOTION_QUERY);
  const clipId = useId();
  const svgRef = useRef<SVGSVGElement>(null);
  const previousStage = useRef<IntroSceneStage | null>(null);
  const [runner] = useState(createSceneRunner);
  const [state, setState] = useState<SplitState>(() =>
    stage === "rest" ? replayState(true) : replayState(still),
  );
  const [tracked, setTracked] = useState({ stage, still });
  const settle = useEffectEvent(onSettle);

  if (tracked.stage !== stage || tracked.still !== still) {
    setTracked({ stage, still });
    setState((previous) => stateForStage(previous, tracked.stage, stage, still));
  }

  useEffect(() => {
    const svg = svgRef.current;
    const from = previousStage.current;
    previousStage.current = stage;
    if (svg === null) return;
    const stopRun = () => {
      runner.stop();
      hideHops(svg);
    };
    if (stage !== "play") return stopRun;
    if (still || from === "rest") {
      settle();
      return stopRun;
    }
    const land = (step: HopStep, last: boolean) =>
      setState((previous) => ({
        sharers: withSharers(previous.sharers, step.item.id, [...previous.sharers[step.item.id], step.person.id]),
        autoplaying: !last,
        countTotals: true,
      }));
    void autoplay(svg, runner.start(), land).then(settle);
    return stopRun;
  }, [stage, still, runner]);

  const react = (next: (sharers: IntroSharers) => IntroSharers, flourish: (svg: SVGSVGElement) => AnimationPlaybackControls[]) => {
    haptics.tap();
    setState((previous) => ({
      sharers: next(previous.autoplaying ? INTRO_DEFAULT_SHARERS : previous.sharers),
      autoplaying: false,
      countTotals: !still,
    }));
    const svg = svgRef.current;
    if (still || svg === null) return;
    const clock = runner.start();
    hideHops(svg);
    onBusy();
    flourish(svg).forEach((controls) => clock.flourish(controls));
    void clock.wait(TOTAL_COUNT_MS).then(onSettle);
  };

  const toggle = (item: IntroItem, person: IntroPerson) =>
    react(
      (sharers) => toggled(sharers, item.id, person.id),
      (svg) => [popIn(scenePart(svg, `slot-${item.id}-${person.id}`))],
    );

  const cycle = (item: IntroItem) =>
    react(
      (sharers) => cycled(sharers, item.id),
      (svg) => [wiggle(scenePart(svg, `chip-${item.id}`))],
    );

  const reset = () =>
    react(
      () => INTRO_DEFAULT_SHARERS,
      (svg) => INTRO_ITEMS.map((item) => wiggle(scenePart(svg, `chip-${item.id}`))),
    );

  const split = splitIntroBill(state.sharers);
  const complete = split.unassignedCents === 0;
  const showTotals = complete && !state.autoplaying;
  const resettable = !state.autoplaying && !sameSharers(state.sharers, INTRO_DEFAULT_SHARERS);

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 360 492"
      role="group"
      aria-label="Quem dividiu cada item"
      className="block size-full overflow-visible select-none"
    >
      <defs>
        <clipPath id={clipId}>
          <rect x="-6" y="-6" width="372" height="502" rx="30" />
        </clipPath>
      </defs>
      <rect x="-6" y="-6" width="372" height="502" rx="30" fill="var(--tint-2)" />
      <g clipPath={`url(#${clipId})`} aria-hidden="true">
        <circle cx="318" cy="64" r="80" fill="var(--income)" opacity=".09" />
        <circle cx="30" cy="330" r="64" fill="var(--income)" opacity=".07" />
        <circle cx="344" cy="170" r="4" fill="var(--income)" opacity=".4" />
      </g>

      <text x="14" y="24" fontSize="10" fontWeight="800" fill="var(--muted-foreground)" aria-hidden="true">
        Toque nas bolinhas pra trocar quem divide
      </text>
      <ResetChip visible={resettable} onReset={reset} />

      {INTRO_ITEMS.map((item, index) => (
        <ItemChip
          key={item.id}
          item={item}
          index={index}
          who={state.sharers[item.id]}
          autoplaying={state.autoplaying}
          onCycle={() => cycle(item)}
          onToggle={(person) => toggle(item, person)}
        />
      ))}

      {INTRO_PEOPLE.map((person, index) => (
        <TrayCard
          key={person.id}
          person={person}
          index={index}
          subtotalCents={split.subtotalCents[person.id]}
          totalCents={split.totalCents[person.id]}
          showTotal={showTotals}
          countUp={state.countTotals && !still}
        />
      ))}

      <g data-part="foot" className="intro-fx">
        <text
          x="180"
          y="478"
          textAnchor="middle"
          fontSize="10.5"
          fontWeight="800"
          fill={complete ? "var(--success-text)" : "var(--primary-text)"}
        >
          {footText(state.autoplaying, split)}
        </text>
      </g>

      <g pointerEvents="none">
        {HOP_STEPS.map((step, index) => (
          <g key={index} data-part="hop" className="intro-transient">
            <SceneAvatar person={step.person} cx={0} cy={0} r={17} />
          </g>
        ))}
      </g>
    </svg>
  );
}

function footText(autoplaying: boolean, split: IntroSplit): string {
  if (autoplaying) return "";
  if (split.unassignedCents > 0) return `Ainda falta dividir ${formatBRL(split.unassignedCents)}`;
  const total = INTRO_PEOPLE.reduce((sum, person) => sum + split.totalCents[person.id], 0);
  return `Somou ${formatBRL(total)}, igual à notinha`;
}
