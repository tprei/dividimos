"use client";

import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { PickTarget } from "@/rooms/domain/pick-line";
import { playGuideAction, type GuideAction } from "@/rooms/ui/guide/guide-room";
import type { GuideSlide, GuideStep } from "@/rooms/ui/guide/guide-slides";
import { REDUCED_MOTION_QUERY, useMediaQuery } from "@/shared/device/use-media-query";

const START_MS = 350;
const TRAVEL_MS = 360;
const PRESS_MS = 120;
const REST_MS = 420;
const DRAG_FRAMES = 22;
const DRAG_FRAME_MS = 26;
const END_MS = 1_200;
const FADE_MS = 160;
const ON_A_ROW = { across: 0.63, down: 0.5 };
const ON_A_CONTROL = { across: 0.5, down: 0.75 };
const THUMB_RADIUS_PX = 11;

interface Point {
  x: number;
  y: number;
}

type Pause = (ms: number) => Promise<void>;

function actionsOf(step: GuideStep): GuideAction[] {
  return step.kind === "drag" ? [{ kind: "share", itemId: step.itemId, percent: step.to }] : [step.action];
}

function pointOf(stage: HTMLElement, at: string, percent?: number): Point | null {
  const target = stage.querySelector<HTMLElement>(at);
  if (!target) return null;
  const frame = stage.getBoundingClientRect();
  const box = target.getBoundingClientRect();
  const left = box.left - frame.left;
  const top = box.top - frame.top;
  if (percent !== undefined) {
    const x = left + THUMB_RADIUS_PX + ((box.width - 2 * THUMB_RADIUS_PX) * percent) / 100;
    return { x, y: top + box.height / 2 };
  }
  const { across, down } = target.dataset.line === undefined ? ON_A_CONTROL : ON_A_ROW;
  return { x: left + box.width * across, y: top + box.height * down };
}

function lastTouch(steps: readonly GuideStep[]): { at: string; percent?: number } | null {
  const step = steps.findLast((candidate) => candidate.kind !== "alone");
  if (!step) return null;
  return step.kind === "drag" ? { at: step.at, percent: step.to } : { at: step.at };
}

function pauseUntil(signal: AbortSignal): Pause {
  return (ms) =>
    new Promise((resolve) => {
      const cancel = () => window.clearTimeout(timer);
      const timer = window.setTimeout(() => {
        signal.removeEventListener("abort", cancel);
        resolve();
      }, ms);
      signal.addEventListener("abort", cancel, { once: true });
    });
}

function easeInOut(progress: number): number {
  return progress < 0.5 ? 2 * progress ** 2 : 1 - (2 - 2 * progress) ** 2 / 2;
}

interface GuidePlayOptions {
  slide: GuideSlide;
  playing: boolean;
  follow: (lineId: string, people: PickTarget, act: () => void) => void;
}

export function useGuidePlay({ slide, playing, follow }: GuidePlayOptions) {
  const still = useMediaQuery(REDUCED_MOTION_QUERY);
  const stage = useRef<HTMLDivElement>(null);
  const finger = useRef<HTMLSpanElement>(null);
  const [room, setRoom] = useState(slide.start);
  const [faded, setFaded] = useState(false);
  const { start, steps } = slide;
  const end = useMemo(() => steps.flatMap(actionsOf).reduce(playGuideAction, start), [start, steps]);

  function moveFinger(at: string, percent?: number): boolean {
    const point = stage.current && pointOf(stage.current, at, percent);
    if (!point || !finger.current) return false;
    finger.current.style.translate = `${point.x}px ${point.y}px`;
    finger.current.dataset.shown = "";
    return true;
  }

  const act = useEffectEvent((action: GuideAction) => {
    const commit = () => flushSync(() => setRoom((current) => playGuideAction(current, action)));
    if (action.kind === "pick") follow(action.itemId, action.people, commit);
    else if (action.kind === "open") follow(action.itemId, [], commit);
    else commit();
  });

  const perform = useEffectEvent(async (step: GuideStep, pause: Pause) => {
    if (step.kind === "alone") {
      delete finger.current?.dataset.shown;
      act(step.action);
      return;
    }
    moveFinger(step.at, step.kind === "drag" ? step.from : undefined);
    await pause(TRAVEL_MS);
    finger.current?.setAttribute("data-down", "");
    await pause(PRESS_MS);
    if (step.kind === "drag") {
      finger.current?.setAttribute("data-dragging", "");
      for (let frame = 1; frame <= DRAG_FRAMES; frame += 1) {
        const percent = step.from + (step.to - step.from) * easeInOut(frame / DRAG_FRAMES);
        act({ kind: "share", itemId: step.itemId, percent });
        moveFinger(step.at, percent);
        await pause(DRAG_FRAME_MS);
      }
    } else {
      act(step.action);
    }
    finger.current?.removeAttribute("data-down");
    finger.current?.removeAttribute("data-dragging");
  });

  const playOn = useEffectEvent(async (pause: Pause) => {
    for (;;) {
      await pause(0);
      setRoom(start);
      setFaded(false);
      await pause(START_MS);
      for (const step of steps) {
        await perform(step, pause);
        await pause(REST_MS);
      }
      delete finger.current?.dataset.shown;
      await pause(END_MS);
      setFaded(true);
      await pause(FADE_MS);
    }
  });

  useEffect(() => {
    if (!playing || still) return;
    const hand = finger.current;
    const stopped = new AbortController();
    void playOn(pauseUntil(stopped.signal));
    return () => {
      stopped.abort();
      for (const mark of ["data-shown", "data-down", "data-dragging"]) hand?.removeAttribute(mark);
    };
  }, [playing, still, slide]);

  const rest = useEffectEvent(() => {
    const touch = lastTouch(steps);
    if (touch) moveFinger(touch.at, touch.percent);
  });

  useLayoutEffect(() => {
    if (!still || !stage.current) return;
    const resized = new ResizeObserver(() => rest());
    resized.observe(stage.current);
    return () => resized.disconnect();
  }, [still, slide]);

  return { room: still ? end : room, faded: faded && !still, stage, finger };
}
