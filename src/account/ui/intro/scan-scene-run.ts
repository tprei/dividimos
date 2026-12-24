import { animate, type EasingFunction, type EasingDefinition, type MotionValue } from "framer-motion";
import type { RefObject } from "react";
import { INTRO_ITEMS, INTRO_TOTAL_CENTS } from "@/account/domain/intro-demo-expense";
import { scenePart, sceneParts, setFlag, setOpacity } from "./scene-dom";
import {
  bump,
  easeBack,
  EASE_IN_OUT,
  EASE_OUT,
  EASE_SNAP,
  popIn,
  press,
  type SceneClock,
} from "./scene-motion";

export interface PhonePose {
  x: number;
  y: number;
  r: number;
  s: number;
}

export const PHONE_REST: PhonePose = { x: 290, y: 412, r: 12, s: 0.92 };
export const PHONE_OFF: PhonePose = { x: 540, y: 330, r: 30, s: 0.92 };
const PHONE_AIM: PhonePose = { x: 112, y: 206, r: -4, s: 1.12 };
const RECEIPT_ROW_Y = [160.5, 181.5, 202.5, 223.5, 244.5];
export const LIST_ROW_Y = [124.5, 149.5, 174.5, 199.5, 224.5];
const RECEIPT_TILT = (-4 * Math.PI) / 180;
const BEAM_FROM = 150;
const BEAM_TO = 258;

interface ScanNodes {
  phone: SVGGElement;
  bump: SVGGElement;
  shutterDot: SVGCircleElement;
  flash: SVGRectElement;
  beam: SVGGElement;
  beamLine: SVGRectElement;
  beamGlow: SVGEllipseElement;
  highlights: SVGRectElement[];
  rows: SVGGElement[];
  ghosts: SVGRectElement[];
  totalWrap: SVGGElement;
  check: SVGGElement;
  checkMark: SVGGElement;
  chips: SVGGElement[];
  chipBodies: SVGGElement[];
}

export interface ScanRun {
  nodes: ScanNodes;
  clock: SceneClock;
  count: MotionValue<number>;
  pose: RefObject<PhonePose>;
}

export function readNodes(svg: SVGSVGElement): ScanNodes {
  return {
    phone: scenePart(svg, "phone"),
    bump: scenePart(svg, "phone-bump"),
    shutterDot: scenePart(svg, "shutter-dot"),
    flash: scenePart(svg, "flash"),
    beam: scenePart(svg, "beam"),
    beamLine: scenePart(svg, "beam-line"),
    beamGlow: scenePart(svg, "beam-glow"),
    highlights: sceneParts(svg, "highlight"),
    rows: sceneParts(svg, "row"),
    ghosts: sceneParts(svg, "ghost"),
    totalWrap: scenePart(svg, "total"),
    check: scenePart(svg, "check"),
    checkMark: scenePart(svg, "check-mark"),
    chips: sceneParts(svg, "chip"),
    chipBodies: sceneParts(svg, "chip-body"),
  };
}

export function poseTransform({ x, y, r, s }: PhonePose): string {
  return `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${r.toFixed(2)}) scale(${s.toFixed(3)})`;
}

export function setPhone(run: ScanRun, pose: PhonePose) {
  run.pose.current = pose;
  run.nodes.phone.setAttribute("transform", poseTransform(pose));
}

function movePhone(run: ScanRun, to: PhonePose, ms: number, ease: EasingDefinition | EasingFunction) {
  const from = run.pose.current;
  return run.clock.play(
    animate(0, 1, {
      duration: ms / 1000,
      ease,
      onUpdate: (t) =>
        setPhone(run, {
          x: from.x + (to.x - from.x) * t,
          y: from.y + (to.y - from.y) * t,
          r: from.r + (to.r - from.r) * t,
          s: from.s + (to.s - from.s) * t,
        }),
    }),
  );
}

function countTo(run: ScanRun, cents: number, ms: number) {
  void run.clock.play(animate(run.count, cents, { duration: ms / 1000, ease: EASE_OUT }));
}

function resetEffects(nodes: ScanNodes) {
  nodes.chips.forEach((chip) => setFlag(chip, "visible", false));
  nodes.highlights.forEach((highlight) => setOpacity(highlight, 0));
  setOpacity(nodes.beam, 0);
  setOpacity(nodes.flash, 0);
}

export function clearResult(run: ScanRun) {
  const { nodes } = run;
  resetEffects(nodes);
  nodes.rows.forEach((row) => setFlag(row, "on", false));
  nodes.ghosts.forEach((ghost) => setFlag(ghost, "off", false));
  setOpacity(nodes.check, 0);
  run.count.set(0);
}

export function showResult(run: ScanRun) {
  const { nodes } = run;
  resetEffects(nodes);
  nodes.rows.forEach((row) => setFlag(row, "on", true));
  nodes.ghosts.forEach((ghost) => setFlag(ghost, "off", true));
  setOpacity(nodes.check, 1);
  run.count.set(INTRO_TOTAL_CENTS);
  setPhone(run, PHONE_REST);
}

function chipTransform(t: number, from: { x: number; y: number }, to: { x: number; y: number }) {
  const control = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - 48 };
  const u = 1 - t;
  const x = u * u * from.x + 2 * u * t * control.x + t * t * to.x;
  const y = u * u * from.y + 2 * u * t * control.y + t * t * to.y;
  const scale = 0.8 + 0.3 * Math.sin(Math.PI * Math.min(1, t * 1.1)) + 0.2 * t;
  const rotation = -6 * (1 - t) + 4 * Math.sin(Math.PI * t);
  return `translate(${x.toFixed(2)} ${y.toFixed(2)}) rotate(${rotation.toFixed(2)}) scale(${scale.toFixed(3)})`;
}

async function flyRow(run: ScanRun, index: number) {
  const { nodes, clock } = run;
  clock.flourish(animate(nodes.highlights[index], { opacity: [0.5, 0] }, { duration: 0.8, ease: "easeOut" }));
  const dy = RECEIPT_ROW_Y[index] - 205;
  const from = { x: 112 - dy * Math.sin(RECEIPT_TILT), y: 205 + dy * Math.cos(RECEIPT_TILT) };
  const to = { x: 268, y: LIST_ROW_Y[index] };
  const chip = nodes.chips[index];
  const body = nodes.chipBodies[index];
  chip.setAttribute("transform", chipTransform(0, from, to));
  setOpacity(body, 1);
  setFlag(chip, "visible", true);
  await clock.play(
    animate(0, 1, {
      duration: 0.6,
      ease: EASE_SNAP,
      onUpdate: (t) => {
        chip.setAttribute("transform", chipTransform(t, from, to));
        setOpacity(body, t > 0.86 ? (1 - t) / 0.14 : 1);
      },
    }),
  );
  setFlag(chip, "visible", false);
  setFlag(nodes.rows[index], "on", true);
  setFlag(nodes.ghosts[index], "off", true);
  const landed = INTRO_ITEMS.slice(0, index + 1).reduce((sum, item) => sum + item.totalCents, 0);
  countTo(run, landed, 360);
}

async function finishScan(run: ScanRun) {
  const { nodes, clock } = run;
  setFlag(nodes.rows[INTRO_ITEMS.length], "on", true);
  countTo(run, INTRO_TOTAL_CENTS, 520);
  void clock.wait(420).then(() => {
    setOpacity(nodes.check, 1);
    clock.flourish(popIn(nodes.checkMark));
    clock.flourish(bump(nodes.totalWrap));
  });
  await clock.wait(560);
  await movePhone(run, PHONE_REST, 760, EASE_SNAP);
}

async function capture(run: ScanRun) {
  const { nodes, clock } = run;
  clock.flourish(press(nodes.shutterDot));
  clock.flourish(bump(nodes.bump));
  void clock.play(animate(0.85, 0, { duration: 0.3, ease: EASE_OUT, onUpdate: (v) => setOpacity(nodes.flash, v) }));
  clearResult(run);
  setOpacity(nodes.beam, 1);
  const flights: Promise<void>[] = [];
  await clock.play(
    animate(BEAM_FROM, BEAM_TO, {
      duration: 1.35,
      ease: EASE_IN_OUT,
      onUpdate: (y) => {
        nodes.beamLine.setAttribute("y", (y - 2).toFixed(2));
        nodes.beamGlow.setAttribute("cy", y.toFixed(2));
        RECEIPT_ROW_Y.forEach((rowY, index) => {
          if (y >= rowY && flights.length === index) flights.push(flyRow(run, index));
        });
      },
    }),
  );
  void clock.play(animate(1, 0, { duration: 0.22, ease: EASE_OUT, onUpdate: (v) => setOpacity(nodes.beam, v) }));
  await Promise.all(flights);
  await clock.wait(320);
  await finishScan(run);
}

async function aimAndCapture(run: ScanRun, ms: number) {
  await movePhone(run, PHONE_AIM, ms, easeBack);
  await run.clock.wait(140);
  await capture(run);
}

export async function autoplay(run: ScanRun) {
  setPhone(run, PHONE_OFF);
  clearResult(run);
  await run.clock.wait(260);
  await aimAndCapture(run, 720);
}

export async function rescan(run: ScanRun) {
  clearResult(run);
  await aimAndCapture(run, 520);
}
