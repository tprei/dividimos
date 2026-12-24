import { animate, type AnimationPlaybackControls, type MotionValue } from "framer-motion";
import { formatBRL } from "@/shared/kernel/cents";
import {
  INTRO_DEFAULT_SHARERS,
  INTRO_PEOPLE,
  splitIntroBill,
  type IntroPerson,
} from "@/account/domain/intro-demo-expense";
import { scenePart, sceneParts, setFlag } from "./scene-dom";
import { bump, EASE_OUT, EASE_SPRING, popIn, press, wiggle, type SceneClock } from "./scene-motion";
import type { IntroSceneStage } from "./scene-stage";

const FIRST_CHARGE_MS = [800, 2900];
const NOTIF_MS = 950;
const PAID_AFTER_NOTIF_MS = 300;
const FINALE_MS = 760;
const CONFETTI_MS = 1700;
const CONFETTI_GRAVITY = 0.00042;
const CONFETTI_ORIGIN = { x: 180, y: 460 };

export interface Debt {
  person: IntroPerson;
  cents: number;
}

const DEFAULT_SPLIT = splitIntroBill(INTRO_DEFAULT_SHARERS);
export const DEBTS: readonly Debt[] = INTRO_PEOPLE.filter((person) => person.id !== "voce").map((person) => ({
  person,
  cents: DEFAULT_SPLIT.totalCents[person.id],
}));

export const OWED_CENTS = DEBTS.reduce((sum, debt) => sum + debt.cents, 0);

export type DebtState = "idle" | "sent" | "paid";

interface Arrival {
  debt: number;
  drop: boolean;
}

export interface ChargeState {
  debts: readonly DebtState[];
  arrivals: readonly Arrival[];
  qrLabel: string;
  finished: boolean;
}

export const START_STATE: ChargeState = {
  debts: DEBTS.map(() => "idle"),
  arrivals: [],
  qrLabel: `${formatBRL(OWED_CENTS)} no total`,
  finished: false,
};

const FINAL_STATE: ChargeState = {
  debts: DEBTS.map(() => "paid"),
  arrivals: DEBTS.map((_, debt) => ({ debt, drop: false })),
  qrLabel: "Tudo recebido",
  finished: true,
};

export function stateForStage(from: IntroSceneStage, to: IntroSceneStage, still: boolean): ChargeState {
  if (still || to === "rest" || (to === "play" && from === "rest")) return FINAL_STATE;
  return START_STATE;
}

export interface ChargeRun {
  svg: SVGSVGElement;
  clock: SceneClock;
  remaining: MotionValue<number>;
  charged: Set<number>;
  paid: Set<number>;
  update: (change: (state: ChargeState) => ChargeState) => void;
  finish: () => void;
}

function withDebt(state: ChargeState, debt: number, next: DebtState): ChargeState {
  return { ...state, debts: state.debts.map((current, index) => (index === debt ? next : current)) };
}

function riseIn(node: Element): AnimationPlaybackControls {
  return animate(
    node,
    { y: [18, 0], scale: [0.8, 1], opacity: [0, 1] },
    { duration: 0.6, ease: EASE_SPRING },
  );
}

export function hideConfetti(svg: SVGSVGElement) {
  sceneParts<SVGGElement>(svg, "confetti").forEach((bit) => setFlag(bit, "visible", false));
}

function burst(run: ChargeRun) {
  const bits = sceneParts<SVGGElement>(run.svg, "confetti").map((node) => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 2.3;
    const speed = 0.16 + Math.random() * 0.2;
    setFlag(node, "visible", true);
    return {
      node,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      spin: (Math.random() - 0.5) * 1.4,
      rotation: Math.random() * 180,
    };
  });
  void run.clock
    .play(
      animate(0, CONFETTI_MS, {
        duration: CONFETTI_MS / 1000,
        ease: "linear",
        onUpdate: (t) => {
          const opacity = t > CONFETTI_MS * 0.65 ? (CONFETTI_MS - t) / (CONFETTI_MS * 0.35) : 1;
          for (const bit of bits) {
            const x = CONFETTI_ORIGIN.x + bit.vx * t;
            const y = CONFETTI_ORIGIN.y + bit.vy * t + 0.5 * CONFETTI_GRAVITY * t * t;
            bit.node.setAttribute(
              "transform",
              `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(bit.rotation + bit.spin * t).toFixed(1)})`,
            );
            bit.node.style.opacity = opacity.toFixed(3);
          }
        },
      }),
    )
    .then(() => hideConfetti(run.svg));
}

function finale(run: ChargeRun) {
  run.update((state) => ({ ...state, qrLabel: "Tudo recebido", finished: true }));
  run.clock.flourish(riseIn(scenePart(run.svg, "banner-body")));
  burst(run);
  run.finish();
}

async function markPaid(run: ChargeRun, debt: number) {
  run.paid.add(debt);
  run.update((state) => withDebt(state, debt, "paid"));
  run.clock.flourish(popIn(scenePart(run.svg, `paid-${debt}`)));
  run.clock.flourish(wiggle(scenePart(run.svg, `card-${debt}`)));
  run.clock.flourish(bump(scenePart(run.svg, "meter")));
  const left = DEBTS.reduce((sum, item, index) => (run.paid.has(index) ? sum : sum + item.cents), 0);
  void run.clock.play(animate(run.remaining, left, { duration: 0.7, ease: EASE_OUT }));
  if (run.paid.size < DEBTS.length) {
    run.update((state) => ({ ...state, qrLabel: `${formatBRL(left)} faltando` }));
    return;
  }
  await run.clock.wait(FINALE_MS);
  finale(run);
}

export async function charge(run: ChargeRun, debt: number) {
  if (run.charged.has(debt)) return;
  run.charged.add(debt);
  const { person, cents } = DEBTS[debt];
  run.update((state) => ({ ...withDebt(state, debt, "sent"), qrLabel: `${formatBRL(cents)} · ${person.name}` }));
  run.clock.flourish(press(scenePart(run.svg, `pill-${debt}`)));
  run.clock.flourish(bump(scenePart(run.svg, "qr")));
  await run.clock.wait(NOTIF_MS);
  run.update((state) => ({ ...state, arrivals: [...state.arrivals, { debt, drop: true }] }));
  await run.clock.wait(PAID_AFTER_NOTIF_MS);
  await markPaid(run, debt);
}

function autoplay(run: ChargeRun) {
  FIRST_CHARGE_MS.forEach((ms, debt) => {
    void run.clock.wait(ms).then(() => charge(run, debt));
  });
}

export function startChargeRun(setup: Omit<ChargeRun, "charged" | "paid">): ChargeRun {
  hideConfetti(setup.svg);
  setup.remaining.set(OWED_CENTS);
  const run: ChargeRun = { ...setup, charged: new Set(), paid: new Set() };
  autoplay(run);
  return run;
}
