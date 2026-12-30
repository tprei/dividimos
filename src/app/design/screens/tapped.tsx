"use client";

import { useEffect, type ReactNode } from "react";

const TAP_EVERY_MS = 50;

/** The whole name of a button, or a pattern for one that also shows an amount or a group. */
type ButtonName = string | RegExp;

function buttonNamed(name: ButtonName): HTMLButtonElement | undefined {
  return [...document.querySelectorAll("button")].find((button) => {
    const shown = button.getAttribute("aria-label") ?? button.textContent?.trim() ?? "";
    return typeof name === "string" ? shown === name : name.test(shown);
  });
}

/** Taps these buttons one after the other, each as soon as it is on the screen. */
export function Tapped({ buttons, children }: { buttons: readonly ButtonName[]; children: ReactNode }) {
  useEffect(() => {
    const left = [...buttons];
    const timer = window.setInterval(() => {
      const button = buttonNamed(left[0]);
      if (!button) return;
      left.shift();
      if (left.length === 0) window.clearInterval(timer);
      button.click();
    }, TAP_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [buttons]);
  return children;
}
