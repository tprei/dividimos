"use client";

import { useEffect, useRef, useState } from "react";
import { closePrompt } from "@/shared/device/closed-prompts";
import { isNativePlatform } from "@/shared/device/native-platform";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

declare global {
  interface Window {
    __pwaInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

export type InstallBrowser = "safari-with-menu" | "safari" | "android";

const SAFARI_WITH_MENU_VERSION = 26;

function isInstalled(): boolean {
  if (isNativePlatform()) return true;
  if (window.matchMedia("(display-mode: standalone)").matches) return true;
  return "standalone" in navigator && navigator.standalone === true;
}

export function installBrowserFor(userAgent: string): InstallBrowser | null {
  if (/Android/.test(userAgent)) return "android";
  if (!/iPhone|iPad|iPod/.test(userAgent)) return null;
  const safari = /iPhone.*Version\/(\d+)/.exec(userAgent);
  return safari !== null && Number(safari[1]) >= SAFARI_WITH_MENU_VERSION ? "safari-with-menu" : "safari";
}

export interface Install {
  browser: InstallBrowser | null;
  guideOpen: boolean;
  setGuideOpen: (open: boolean) => void;
  start: () => Promise<void>;
}

export function useInstall(): Install {
  const [browser, setBrowser] = useState<InstallBrowser | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const installed = useRef(false);

  useEffect(() => {
    const sync = () => {
      const next = installed.current || isInstalled() ? null : installBrowserFor(navigator.userAgent);
      setBrowser(next);
      if (next === null) setGuideOpen(false);
    };
    const onAppInstalled = () => {
      installed.current = true;
      sync();
    };

    sync();
    const standaloneQuery = window.matchMedia("(display-mode: standalone)");
    standaloneQuery.addEventListener("change", sync);
    window.addEventListener("appinstalled", onAppInstalled);
    window.addEventListener("visibilitychange", sync);
    return () => {
      standaloneQuery.removeEventListener("change", sync);
      window.removeEventListener("appinstalled", onAppInstalled);
      window.removeEventListener("visibilitychange", sync);
    };
  }, []);

  const start = async () => {
    const event = window.__pwaInstallPrompt;
    if (!event) {
      setGuideOpen(true);
      return;
    }
    window.__pwaInstallPrompt = null;
    try {
      await event.prompt();
      const { outcome } = await event.userChoice;
      if (outcome === "accepted") {
        installed.current = true;
        setBrowser(null);
      } else {
        closePrompt("install");
      }
    } catch {
      setGuideOpen(true);
    }
  };

  return { browser, guideOpen, setGuideOpen, start };
}
