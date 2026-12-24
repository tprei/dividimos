"use client";

import { Capacitor } from "@capacitor/core";
import { useEffect } from "react";

const LARGE_FROM = 1.25;
const DEFAULT_TEXT_PX = 16;
const IOS_DEFAULT_BODY_PX = 17;
const IOS_MAX_SCALE = 1.5;

/** iOS web views ignore the system text size unless the page reads it from the system body font. */
function followIosTextSize(): () => void {
  if (Capacitor.getPlatform() !== "ios") return () => undefined;
  const root = document.documentElement;
  const probe = document.createElement("span");
  probe.setAttribute("aria-hidden", "true");
  probe.className = "pointer-events-none invisible absolute top-0 left-0 [font:-apple-system-body]";
  document.body.append(probe);
  const apply = () => {
    const scale = Math.min(parseFloat(getComputedStyle(probe).fontSize) / IOS_DEFAULT_BODY_PX, IOS_MAX_SCALE);
    root.style.fontSize = scale > 1 ? `${Math.round(scale * 100)}%` : "";
  };
  document.addEventListener("visibilitychange", apply);
  apply();
  return () => {
    document.removeEventListener("visibilitychange", apply);
    probe.remove();
    root.style.removeProperty("font-size");
  };
}

/**
 * Marks the page when the phone's text size is well above the default, so rows
 * can stack instead of cutting names. The size is measured, not read from a
 * setting: Android enlarges only the text, browsers enlarge `rem`.
 */
export function useTextScale() {
  useEffect(() => {
    const stopFollowing = followIosTextSize();
    const probe = document.createElement("span");
    probe.textContent = "M";
    probe.setAttribute("aria-hidden", "true");
    probe.className = "pointer-events-none invisible absolute top-0 left-0 inline-block text-base leading-none";
    document.body.append(probe);
    const apply = () => {
      const scale = probe.getBoundingClientRect().height / DEFAULT_TEXT_PX;
      document.documentElement.toggleAttribute("data-large-text", scale >= LARGE_FROM);
    };
    const observer = new ResizeObserver(apply);
    observer.observe(probe);
    apply();
    return () => {
      observer.disconnect();
      probe.remove();
      document.documentElement.removeAttribute("data-large-text");
      stopFollowing();
    };
  }, []);
}
