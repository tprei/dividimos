"use client";

import { useMotionValue } from "framer-motion";
import { useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { haptics } from "@/shared/device/haptics";
import { REDUCED_MOTION_QUERY, useMediaQuery } from "@/shared/device/use-media-query";
import { createSceneRunner } from "./scene-motion";
import type { IntroSceneProps, IntroSceneStage } from "./scene-stage";
import {
  type ChargeRun,
  type ChargeState,
  stateForStage,
  OWED_CENTS,
  hideConfetti,
  startChargeRun,
  charge,
  START_STATE,
  DEBTS,
} from "./charge-scene-run";
import { Meter, DebtCard, QrCard, Coins, Notification } from "./charge-scene-parts";

const CONFETTI_COUNT = 42;
const CONFETTI_COLORS = [
  "var(--primary)",
  "var(--success)",
  "var(--pix)",
  "var(--avatar-tone-2)",
  "var(--warning)",
  "var(--accent)",
  "var(--secondary)",
];

export function ChargeScene({ stage, onSettle, onBusy }: IntroSceneProps) {
  const still = useMediaQuery(REDUCED_MOTION_QUERY);
  const clipId = useId();
  const svgRef = useRef<SVGSVGElement>(null);
  const runRef = useRef<ChargeRun | null>(null);
  const previousStage = useRef<IntroSceneStage | null>(null);
  const [runner] = useState(createSceneRunner);
  const [state, setState] = useState<ChargeState>(() => stateForStage(stage, stage, still));
  const [tracked, setTracked] = useState({ stage, still });
  const remaining = useMotionValue(state.finished ? 0 : OWED_CENTS);
  const settle = useEffectEvent(onSettle);

  if (tracked.stage !== stage || tracked.still !== still) {
    setTracked({ stage, still });
    setState(stateForStage(tracked.stage, stage, still));
  }

  useLayoutEffect(() => {
    const svg = svgRef.current;
    const from = previousStage.current;
    previousStage.current = stage;
    if (svg === null) return;
    const stopRun = () => {
      runner.stop();
      runRef.current = null;
      hideConfetti(svg);
    };
    const final = still || stage === "rest" || (stage === "play" && from === "rest");
    remaining.set(final ? 0 : OWED_CENTS);
    if (stage !== "play") return stopRun;
    if (final) {
      settle();
      return stopRun;
    }
    runRef.current = startChargeRun({ svg, clock: runner.start(), remaining, update: setState, finish: settle });
    return stopRun;
  }, [stage, still, runner, remaining]);

  const handleCharge = (debt: number) => {
    const run = runRef.current;
    if (still || run === null || state.debts[debt] !== "idle") return;
    haptics.tap();
    onBusy();
    void charge(run, debt);
  };

  const handleReplay = () => {
    haptics.tap();
    const svg = svgRef.current;
    if (still || svg === null) return;
    onBusy();
    setState(START_STATE);
    runRef.current = startChargeRun({ svg, clock: runner.start(), remaining, update: setState, finish: onSettle });
  };

  return (
    <svg ref={svgRef} viewBox="0 0 360 492" aria-hidden="true" className="block size-full overflow-visible select-none">
      <defs>
        <clipPath id={clipId}>
          <rect x="-6" y="-6" width="372" height="502" rx="30" />
        </clipPath>
      </defs>
      <rect x="-6" y="-6" width="372" height="502" rx="30" fill="var(--tint-3)" />
      <g clipPath={`url(#${clipId})`}>
        <circle cx="40" cy="80" r="84" fill="var(--accent)" opacity=".22" />
        <circle cx="330" cy="300" r="70" fill="var(--pix)" opacity=".10" />
        <circle cx="318" cy="36" r="5" fill="var(--pix)" opacity=".4" />
      </g>

      <Meter remaining={remaining} />

      {DEBTS.map((debt, index) => (
        <DebtCard key={debt.person.id} debt={debt} index={index} state={state.debts[index]} onCharge={handleCharge} />
      ))}

      <QrCard label={state.qrLabel} />
      <Coins />

      <g>
        {state.arrivals.map((arrival, slot) => (
          <Notification key={arrival.debt} debt={DEBTS[arrival.debt]} slot={slot} drop={arrival.drop} />
        ))}
      </g>

      <g
        opacity={state.finished ? 1 : 0}
        pointerEvents={state.finished ? undefined : "none"}
        className="cursor-pointer"
        onClick={handleReplay}
      >
        <g data-part="banner-body" className="intro-fx">
          <rect x="62" y="438" width="236" height="44" rx="22" fill="var(--success)" />
          <circle cx="87" cy="460" r="11" fill="var(--on-art-white)" fillOpacity=".25" />
          <path
            d="M82.2,460 l3.3,3.4 l5.6,-6.4"
            fill="none"
            stroke="var(--on-art-white)"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <text x="106" y="465" fontSize="13" fontWeight="900" fill="var(--on-art-white)">
            Tudo certo, no centavo.
          </text>
        </g>
      </g>

      <g pointerEvents="none">
        {Array.from({ length: CONFETTI_COUNT }, (_, index) => (
          <g key={index} data-part="confetti" className="intro-transient">
            {index % 3 === 0 ? (
              <circle r={2.4 + ((index * 7) % 12) / 10} fill={CONFETTI_COLORS[index % CONFETTI_COLORS.length]} />
            ) : (
              <rect x="-3.5" y="-1.8" width="7" height="3.6" rx="1" fill={CONFETTI_COLORS[index % CONFETTI_COLORS.length]} />
            )}
          </g>
        ))}
      </g>
    </svg>
  );
}
