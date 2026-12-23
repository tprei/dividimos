"use client";

import { useEffect } from "react";

const LARGE_FROM = 1.25;
const DEFAULT_TEXT_PX = 16;

/**
 * Marks the page when the phone's text size is well above the default, so rows
 * can stack instead of cutting names. The size is measured, not read from a
 * setting: Android enlarges only the text, browsers enlarge `rem`.
 */
export function useTextScale() {
  useEffect(() => {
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
    };
  }, []);
}
