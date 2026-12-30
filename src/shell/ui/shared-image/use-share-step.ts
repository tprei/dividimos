import { useSearchParams } from "next/navigation";
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";
import type { PaymentMode } from "@/settlements/domain/payment-pair";

/** What the person said about the image so far. Null while they have not said what it is. */
export type ShareStep = { mode: PaymentMode; someoneElse: boolean } | null;

/** How many of these steps are behind the current one, so leaving can take all of them back. */
const DEPTH = "sharedImageDepth";

function stepIn(params: { get(name: string): string | null }): ShareStep {
  const mode = params.get("pix");
  if (mode !== "pay" && mode !== "collect") return null;
  return { mode, someoneElse: params.get("who") === "other" };
}

const keyOf = (step: ShareStep) => (step === null ? "" : `${step.mode}:${step.someoneElse}`);

export function stepsBehind(): number {
  const depth: unknown = window.history.state?.[DEPTH];
  return typeof depth === "number" ? depth : 0;
}

function go(step: ShareStep, how: "push" | "replace"): void {
  const url = new URL(window.location.href);
  // A second tap lands before the new step is drawn.
  if (keyOf(stepIn(url.searchParams)) === keyOf(step)) return;
  url.searchParams.delete("pix");
  url.searchParams.delete("who");
  if (step !== null) url.searchParams.set("pix", step.mode);
  if (step?.someoneElse) url.searchParams.set("who", "other");
  const address = `${url.pathname}${url.search}`;
  if (how === "push") window.history.pushState({ [DEPTH]: stepsBehind() + 1 }, "", address);
  else window.history.replaceState({ [DEPTH]: stepsBehind() }, "", address);
}

/** Keeps the steps in the address, so the phone's back gesture goes to the previous one without a round trip. */
export function useShareStep(screenRef: RefObject<HTMLElement | null>) {
  const step = stepIn(useSearchParams());
  const mode = step?.mode;
  const key = keyOf(step);
  const shown = useRef({ key, mode });

  // Each step starts at the top, with focus where the person continues.
  useLayoutEffect(() => {
    const previous = shown.current;
    if (previous.key === key) return;
    shown.current = { key, mode };
    const screen = screenRef.current;
    screen?.closest("main")?.scrollTo({ top: 0 });
    screen
      ?.querySelector<HTMLElement>(mode === undefined ? `[data-pix="${previous.mode}"]` : "[data-question]")
      ?.focus({ preventScroll: true });
  }, [key, mode, screenRef]);

  const openSide = useCallback((next: PaymentMode) => go({ mode: next, someoneElse: false }, "push"), []);
  const swapSide = useCallback((next: PaymentMode) => go({ mode: next, someoneElse: false }, "replace"), []);
  const openSomeoneElse = useCallback((next: PaymentMode) => go({ mode: next, someoneElse: true }, "push"), []);
  const back = useCallback(() => {
    if (stepsBehind() > 0) {
      window.history.back();
      return;
    }
    const current = stepIn(new URL(window.location.href).searchParams);
    go(current?.someoneElse ? { ...current, someoneElse: false } : null, "replace");
  }, []);

  return { step, openSide, swapSide, openSomeoneElse, back };
}
