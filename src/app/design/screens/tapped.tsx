"use client";

import { useEffect, type ReactNode } from "react";

const TAP_EVERY_MS = 50;

function buttonNamed(name: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll("button")].find(
    (button) => (button.getAttribute("aria-label") ?? button.textContent?.trim()) === name,
  );
}

/** Taps these buttons one after the other, each as soon as it is on the screen. */
export function Tapped({ buttons, children }: { buttons: readonly string[]; children: ReactNode }) {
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
