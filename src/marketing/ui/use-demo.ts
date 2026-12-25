"use client";

import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { flushSync } from "react-dom";
import { playDemo, type DemoStep } from "./demo-play";

export interface DemoState {
  playing: boolean;
  cue: string | null;
}

function openingCue([first]: readonly DemoStep[]): string | null {
  return "cue" in first ? first.cue : null;
}

export function useDemo(steps: readonly DemoStep[]) {
  const stageRef = useRef<HTMLDivElement>(null);
  const fingerRef = useRef<HTMLElement>(null);
  const acting = useRef(false);
  const [run, setRun] = useState(0);
  const [cue, setCue] = useState<string | null>(null);
  const [yours, setYours] = useState(false);

  useEffect(() => {
    const root = stageRef.current;
    const finger = fingerRef.current;
    if (yours || !root || !finger) return;
    return playDemo({
      root,
      finger,
      acting,
      steps,
      onCue: (next) => flushSync(() => setCue(next)),
      onLoop: () => {
        setCue(openingCue(steps));
        setRun((current) => current + 1);
      },
    });
  }, [yours, run, steps]);

  const takeOver = () => {
    if (!acting.current) setYours(true);
  };

  const takeOverInside = (event: SyntheticEvent<HTMLElement>) => {
    if (event.target !== event.currentTarget) takeOver();
  };

  const replay = () => {
    setCue(openingCue(steps));
    setRun(run + 1);
    setYours(false);
    stageRef.current?.focus({ preventScroll: true });
  };

  const state: DemoState = { playing: !yours, cue };
  return { stageRef, fingerRef, run, state, yours, takeOver, takeOverInside, replay };
}
