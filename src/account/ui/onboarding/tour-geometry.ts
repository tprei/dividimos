"use client";

import { TOUR_STEPS } from "./tour-steps";

export interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const PADDING = 8;
export const BORDER_RADIUS = 16;

function getTargetRect(selector: string): SpotlightRect | null {
  const el = document.querySelector(selector);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return {
    top: rect.top - PADDING,
    left: rect.left - PADDING,
    width: rect.width + PADDING * 2,
    height: rect.height + PADDING * 2,
  };
}

export function stepRect(index: number): SpotlightRect | null {
  const step = TOUR_STEPS[index];
  if (!step) return null;
  return getTargetRect(step.target);
}

export function scrollToTarget(selector: string): void {
  const el = document.querySelector(selector);
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const viewportH = window.innerHeight;
  if (rect.top < 80 || rect.bottom > viewportH - 80) {
    el.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "center" });
  }
}
