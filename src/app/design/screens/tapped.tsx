"use client";

import { useEffect, useState, type ReactNode } from "react";
import { typeInto } from "./typed";

const TAP_EVERY_MS = 50;

/** The whole name of a button, a pattern for one that also shows an amount or a group, or a text to type in a field. */
export type Tap = string | RegExp | { type: string; into: string };

function buttonNamed(name: string | RegExp): HTMLButtonElement | undefined {
  return [...document.querySelectorAll("button")].find((button) => {
    const shown = button.getAttribute("aria-label") ?? button.textContent?.trim() ?? "";
    return typeof name === "string" ? shown === name : name.test(shown);
  });
}

function take(tap: Tap): boolean {
  if (typeof tap === "string" || tap instanceof RegExp) {
    const button = buttonNamed(tap);
    button?.click();
    return button !== undefined;
  }
  const field = document.querySelector(tap.into);
  if (!(field instanceof HTMLInputElement)) return false;
  typeInto(field, tap.type);
  return true;
}

/** Taps these buttons one after the other, each as soon as it is on the screen. */
export function Tapped({ buttons, children }: { buttons: readonly Tap[]; children: ReactNode }) {
  const [taken, setTaken] = useState(0);
  const tap = buttons.at(taken);

  useEffect(() => {
    if (tap === undefined) return;
    const timer = window.setInterval(() => {
      if (!take(tap)) return;
      window.clearInterval(timer);
      setTaken((count) => count + 1);
    }, TAP_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [tap]);

  return (
    <>
      {children}
      {tap !== undefined && <span data-loading hidden />}
    </>
  );
}
