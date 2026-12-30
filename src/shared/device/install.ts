"use client";

import { createContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { closeInstallPrompt } from "@/shared/device/closed-prompts";
import { isNativePlatform } from "@/shared/device/native-platform";
import { BRAND } from "@/shared/kernel/brand";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

declare global {
  interface Window {
    __pwaInstallPrompt?: BeforeInstallPromptEvent | null;
    __pwaInstalled?: boolean;
  }
}

export type InstallBrowser = "iphone" | "ios" | "android" | "ios-in-app" | "android-in-app";
export type GuideBrowser = Exclude<InstallBrowser, "iphone">;

const IN_APP_BROWSER =
  /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Telegram|Twitter|LinkedInApp|Snapchat|Pinterest|TikTok|musical_ly|BytedanceWebview|MicroMessenger|Line\/|GSA\/|; wv\)/;

function isInstalled(): boolean {
  if (window.__pwaInstalled || isNativePlatform()) return true;
  if (window.matchMedia("(display-mode: standalone)").matches) return true;
  return "standalone" in navigator && navigator.standalone === true;
}

function installBrowserFor(userAgent: string): InstallBrowser | null {
  const android = /Android/.test(userAgent);
  const tablet = !android && /iPad|iPod/.test(userAgent);
  if (!android && !tablet) return /iPhone/.test(userAgent) ? "iphone" : null;
  const inApp = IN_APP_BROWSER.test(userAgent) || (!android && !/Safari\//.test(userAgent));
  if (android) return inApp ? "android-in-app" : "android";
  return inApp ? "ios-in-app" : "ios";
}

function currentBrowser(): InstallBrowser | null {
  return isInstalled() ? null : installBrowserFor(navigator.userAgent);
}

function watchBrowser(onChange: () => void): () => void {
  const onAppInstalled = () => {
    window.__pwaInstalled = true;
    onChange();
  };
  const onInstallOffered = () => {
    window.__pwaInstalled = false;
    onChange();
  };
  const standaloneQuery = window.matchMedia("(display-mode: standalone)");
  standaloneQuery.addEventListener("change", onChange);
  window.addEventListener("appinstalled", onAppInstalled);
  window.addEventListener("beforeinstallprompt", onInstallOffered);
  window.addEventListener("visibilitychange", onChange);
  return () => {
    standaloneQuery.removeEventListener("change", onChange);
    window.removeEventListener("appinstalled", onAppInstalled);
    window.removeEventListener("beforeinstallprompt", onInstallOffered);
    window.removeEventListener("visibilitychange", onChange);
  };
}

export interface Install {
  browser: InstallBrowser | null;
  guideOpen: boolean;
  setGuideOpen: (open: boolean) => void;
  start: () => Promise<void>;
  pending: boolean;
}

export const InstallContext = createContext<Pick<Install, "browser" | "pending" | "start"> | null>(null);

export function useInstall(): Install {
  const browser = useSyncExternalStore(watchBrowser, currentBrowser, () => null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const prompting = useRef(false);

  useEffect(() => {
    const closeGuide = () => setGuideOpen(false);
    window.addEventListener("appinstalled", closeGuide);
    return () => window.removeEventListener("appinstalled", closeGuide);
  }, []);

  const start: Install["start"] = async () => {
    if (prompting.current || isInstalled()) return;
    closeInstallPrompt();
    if (browser === "iphone") {
      window.location.assign(BRAND.appStoreUrl);
      return;
    }
    const event = browser === "android" ? window.__pwaInstallPrompt : null;
    if (!event) {
      setGuideOpen(true);
      return;
    }
    window.__pwaInstallPrompt = null;
    prompting.current = true;
    setPending(true);
    try {
      await event.prompt();
      const { outcome } = await event.userChoice;
      if (outcome === "dismissed") return;
      window.__pwaInstalled = true;
    } catch {
      setGuideOpen(true);
    } finally {
      prompting.current = false;
      setPending(false);
    }
  };

  return { browser, guideOpen, setGuideOpen, start, pending };
}
