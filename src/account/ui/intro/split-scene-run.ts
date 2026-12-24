import { animate, cubicBezier } from "framer-motion";
import {
  INTRO_DEFAULT_SHARERS,
  INTRO_ITEMS,
  INTRO_PEOPLE,
  type IntroItem,
  type IntroItemId,
  type IntroPerson,
  type IntroPersonId,
  type IntroSharers,
} from "@/account/domain/intro-demo-expense";
import { scenePart, sceneParts, setFlag } from "./scene-dom";
import { popIn, press, type SceneClock } from "./scene-motion";
import type { IntroSceneStage } from "./scene-stage";

export const CHIP_Y0 = 42;
export const CHIP_STEP = 60;
export const CHIP_H = 52;
export const SLOT_X = [212, 262, 312];
export const TRAY_Y = 346;
export const TRAY_X = [12, 127, 242];
const HOP_LIFT = 54;
const HOP_FIRST_MS = 420;
const HOP_GAP_MS = 290;
export const TOTAL_COUNT_MS = 380;
const easeInOut = cubicBezier(0.65, 0, 0.35, 1);
const NO_SHARERS: IntroSharers = { chopp: [], batata: [], caipirinha: [], pastel: [], guarana: [] };
const CYCLE: readonly (readonly IntroPersonId[])[] = [
  ["voce"],
  ["bia"],
  ["leo"],
  ["voce", "bia"],
  ["voce", "leo"],
  ["bia", "leo"],
  ["voce", "bia", "leo"],
];

export interface HopStep {
  item: IntroItem;
  person: IntroPerson;
  personIndex: number;
  itemIndex: number;
}

export const HOP_STEPS: readonly HopStep[] = INTRO_ITEMS.flatMap((item, itemIndex) =>
  INTRO_PEOPLE.flatMap((person, personIndex) =>
    INTRO_DEFAULT_SHARERS[item.id].includes(person.id) ? [{ item, person, personIndex, itemIndex }] : [],
  ),
);

export interface SplitState {
  sharers: IntroSharers;
  autoplaying: boolean;
  countTotals: boolean;
}

export function replayState(still: boolean): SplitState {
  return still
    ? { sharers: INTRO_DEFAULT_SHARERS, autoplaying: false, countTotals: false }
    : { sharers: NO_SHARERS, autoplaying: true, countTotals: false };
}

export function stateForStage(previous: SplitState, from: IntroSceneStage, to: IntroSceneStage, still: boolean): SplitState {
  if (to === "rest" || (to === "play" && from === "rest")) {
    if (previous.autoplaying) return { sharers: INTRO_DEFAULT_SHARERS, autoplaying: false, countTotals: false };
    return { ...previous, countTotals: false };
  }
  return replayState(still);
}

export function withSharers(sharers: IntroSharers, itemId: IntroItemId, next: readonly IntroPersonId[]): IntroSharers {
  const updated: Record<IntroItemId, readonly IntroPersonId[]> = { ...sharers };
  updated[itemId] = INTRO_PEOPLE.filter((person) => next.includes(person.id)).map((person) => person.id);
  return updated;
}

export function sameSharers(a: IntroSharers, b: IntroSharers): boolean {
  return INTRO_ITEMS.every(
    (item) => a[item.id].length === b[item.id].length && a[item.id].every((id) => b[item.id].includes(id)),
  );
}

export function toggled(sharers: IntroSharers, itemId: IntroItemId, personId: IntroPersonId): IntroSharers {
  const current = sharers[itemId];
  const next = current.includes(personId) ? current.filter((id) => id !== personId) : [...current, personId];
  return withSharers(sharers, itemId, next);
}

export function cycled(sharers: IntroSharers, itemId: IntroItemId): IntroSharers {
  const current = sharers[itemId];
  const at = CYCLE.findIndex(
    (option) => option.length === current.length && option.every((id) => current.includes(id)),
  );
  return withSharers(sharers, itemId, CYCLE[(at + 1) % CYCLE.length]);
}

function hopTransform(t: number, step: HopStep): string {
  const from = { x: TRAY_X[step.personIndex] + 53, y: TRAY_Y + 27 };
  const to = { x: 12 + SLOT_X[step.personIndex], y: CHIP_Y0 + step.itemIndex * CHIP_STEP + 26 };
  const e = easeInOut(t);
  const x = from.x + (to.x - from.x) * e;
  const y = from.y + (to.y - from.y) * e - HOP_LIFT * 4 * e * (1 - e);
  const scale = (1 + (13 / 17 - 1) * e) * (1 + 0.12 * Math.sin(Math.PI * t));
  return `translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${scale.toFixed(3)})`;
}

export function hideHops(svg: SVGSVGElement) {
  sceneParts<SVGGElement>(svg, "hop").forEach((hop) => setFlag(hop, "visible", false));
}

async function playHop(svg: SVGSVGElement, clock: SceneClock, step: HopStep, index: number) {
  const hop = sceneParts<SVGGElement>(svg, "hop")[index];
  clock.flourish(press(scenePart(svg, `tray-avatar-${step.person.id}`)));
  hop.setAttribute("transform", hopTransform(0, step));
  setFlag(hop, "visible", true);
  await clock.play(
    animate(0, 1, {
      duration: 0.54,
      ease: "linear",
      onUpdate: (t) => hop.setAttribute("transform", hopTransform(t, step)),
    }),
  );
  setFlag(hop, "visible", false);
}

export async function autoplay(svg: SVGSVGElement, clock: SceneClock, land: (step: HopStep, last: boolean) => void) {
  await Promise.all(
    HOP_STEPS.map(async (step, index) => {
      await clock.wait(HOP_FIRST_MS + index * HOP_GAP_MS);
      await playHop(svg, clock, step, index);
      const last = index === HOP_STEPS.length - 1;
      land(step, last);
      clock.flourish(popIn(scenePart(svg, `slot-${step.item.id}-${step.person.id}`)));
      if (last) clock.flourish(popIn(scenePart(svg, "foot")));
    }),
  );
}
