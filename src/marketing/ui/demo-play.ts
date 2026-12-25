import { watchOnScreen } from "./on-screen";

export type DemoStep =
  | { wait: number }
  | { cue: string }
  | { tap: string }
  | { type: string; into: string };

export interface DemoStage {
  root: HTMLElement;
  finger: HTMLElement;
  acting: { current: boolean };
  steps: readonly DemoStep[];
  onCue: (cue: string) => void;
  onLoop: () => void;
}

const TRAVEL_MS = 620;
const PRESS_MS = 170;
const RELEASE_MS = 240;
const SCROLL_MS = 420;
const SCROLL_SPARE_PX = 28;
const KEY_MS = 120;
const SHOWN_AT = 0.35;
const LONG_WAIT_MS = 900;

function shownGate(root: HTMLElement) {
  let inView = false;
  let waiting: (() => void) | null = null;
  const settle = () => {
    if (!inView || document.hidden || !waiting) return;
    const go = waiting;
    waiting = null;
    go();
  };
  const unwatch = watchOnScreen(root, { share: SHOWN_AT }, (shown) => {
    inView = shown;
    settle();
  });
  document.addEventListener("visibilitychange", settle);
  return {
    pass: () =>
      new Promise<void>((resolve) => {
        waiting = resolve;
        settle();
      }),
    close: () => {
      waiting = null;
      unwatch();
      document.removeEventListener("visibilitychange", settle);
    },
  };
}

function placeFinger(root: HTMLElement, finger: HTMLElement, target: HTMLElement) {
  const frame = root.getBoundingClientRect();
  const box = target.getBoundingClientRect();
  const x = box.left + box.width / 2 - frame.left;
  const y = box.top + box.height / 2 - frame.top;
  finger.style.transform = `translate(${x}px, ${y}px)`;
  finger.dataset.shown = "";
}

function scrollTo(target: HTMLElement): boolean {
  const page = target.closest<HTMLElement>("[data-scrolls]");
  if (!page) return false;
  const hidden = target.getBoundingClientRect().bottom - page.getBoundingClientRect().bottom;
  if (hidden <= 0) return false;
  page.scrollTop += hidden + SCROLL_SPARE_PX;
  return true;
}

export function playDemo({ root, finger, acting, steps, onCue, onLoop }: DemoStage): () => void {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const gate = shownGate(root);
  let stopped = false;
  let typing: HTMLInputElement | null = null;

  const pause = async (ms: number) => {
    await new Promise((resolve) => setTimeout(resolve, still ? 0 : ms));
    if (!still) await gate.pass();
  };

  const find = (name: string) => root.querySelector<HTMLElement>(`[data-tap="${name}"]`);

  const tap = async (name: string) => {
    const target = find(name);
    if (!target) return;
    if (scrollTo(target)) await pause(SCROLL_MS);
    if (stopped) return;
    if (!still) {
      placeFinger(root, finger, target);
      await pause(TRAVEL_MS);
      if (stopped) return;
      finger.dataset.down = "";
      await pause(PRESS_MS);
      delete finger.dataset.down;
      if (stopped) return;
    }
    acting.current = true;
    target.click();
    acting.current = false;
    await pause(RELEASE_MS);
  };

  const type = async (text: string, into: string) => {
    const field = find(into);
    if (stopped || !(field instanceof HTMLInputElement)) return;
    typing = field;
    for (let length = 1; length <= text.length && !stopped; length += 1) {
      field.value = text.slice(0, length);
      await pause(KEY_MS);
    }
    typing = null;
  };

  const play = async () => {
    await pause(0);
    for (const step of steps) {
      if (stopped) return;
      if ("wait" in step) {
        if (step.wait >= LONG_WAIT_MS) delete finger.dataset.shown;
        await pause(step.wait);
      }
      else if ("cue" in step) {
        onCue(step.cue);
        await pause(0);
      }
      else if ("tap" in step) await tap(step.tap);
      else await type(step.type, step.into);
    }
    if (!stopped && !still) onLoop();
  };
  void play();

  return () => {
    stopped = true;
    gate.close();
    if (typing) typing.value = "";
    delete finger.dataset.shown;
    delete finger.dataset.down;
  };
}
