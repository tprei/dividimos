import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BOOT_SPLASH_HANDOFF_SCRIPT,
  BOOT_SPLASH_ID,
  BOOT_SPLASH_START_SCRIPT,
  LAUNCH_IMAGES,
} from "@/shared/device/boot-splash";
import { applyTheme } from "@/shared/device/theme";

const nativePromise = vi.fn(() => Promise.resolve());

function run(script: string): void {
  new Function(script)();
}

function openAs({ native = false, matching = [] }: { native?: boolean; matching?: string[] }): void {
  vi.stubGlobal("Capacitor", native ? { isNativePlatform: () => true, nativePromise } : undefined);
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) => ({ matches: matching.some((part) => query.includes(part)) }) as MediaQueryList,
  );
}

function splashing(): boolean {
  return document.documentElement.dataset.splash !== undefined;
}

function themeColor(): string | null | undefined {
  return document.querySelector('meta[name="theme-color"]')?.getAttribute("content");
}

beforeEach(() => {
  vi.useFakeTimers();
  nativePromise.mockClear();
  sessionStorage.clear();
  delete document.documentElement.dataset.splash;
  document.documentElement.classList.add("dark");
  document.head.innerHTML = `<meta name="theme-color" content="#09243f">`;
  document.body.innerHTML = `<div id="${BOOT_SPLASH_ID}"><i></i></div>`;
});

afterEach(() => {
  vi.useRealTimers();
  document.documentElement.classList.remove("dark");
  document.head.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("boot splash", () => {
  it("covers the first page of a native launch and not the next ones", () => {
    openAs({ native: true });
    run(BOOT_SPLASH_START_SCRIPT);
    expect(splashing()).toBe(true);

    delete document.documentElement.dataset.splash;
    run(BOOT_SPLASH_START_SCRIPT);
    expect(splashing()).toBe(false);
  });

  it("covers an installed web app", () => {
    openAs({ matching: ["standalone"] });
    run(BOOT_SPLASH_START_SCRIPT);
    expect(splashing()).toBe(true);
  });

  it("never covers a page in a browser tab", () => {
    openAs({});
    run(BOOT_SPLASH_START_SCRIPT);
    expect(splashing()).toBe(false);
  });

  it("skips the motion under reduced motion and still releases the native splash", () => {
    openAs({ native: true, matching: ["reduce"] });
    run(BOOT_SPLASH_START_SCRIPT);
    run(BOOT_SPLASH_HANDOFF_SCRIPT);
    document.dispatchEvent(new Event("DOMContentLoaded"));
    expect(splashing()).toBe(false);
    expect(nativePromise).not.toHaveBeenCalled();
    vi.advanceTimersToNextFrame();
    vi.advanceTimersToNextFrame();
    expect(nativePromise).toHaveBeenCalledExactlyOnceWith("SplashScreen", "hide", { fadeOutDuration: 200 });
  });

  it("releases the native splash on time when the phone draws no frame", () => {
    openAs({ native: true });
    vi.stubGlobal("requestAnimationFrame", () => 0);
    run(BOOT_SPLASH_START_SCRIPT);
    run(BOOT_SPLASH_HANDOFF_SCRIPT);
    vi.advanceTimersByTime(1000);
    expect(nativePromise).toHaveBeenCalledOnce();
  });

  it("keeps the theme colour yellow until the splash ends, then gives the theme back", () => {
    openAs({ matching: ["standalone"] });
    run(BOOT_SPLASH_START_SCRIPT);
    run(BOOT_SPLASH_HANDOFF_SCRIPT);
    applyTheme("dark");
    expect(themeColor()).toBe("#FEA101");

    document.getElementById(BOOT_SPLASH_ID)?.dispatchEvent(new Event("animationend"));
    expect(themeColor()).toBe("#09243f");
  });

  it("has a launch image of the exact pixel size behind every link", () => {
    for (const { url, media } of LAUNCH_IMAGES) {
      const png = readFileSync(`public${url}`);
      const width = Number(/device-width: (\d+)px/.exec(media)?.[1]);
      const scale = Number(/device-pixel-ratio: (\d)/.exec(media)?.[1]);
      expect(png.readUInt32BE(16)).toBe(width * scale);
      expect(url).toBe(`/images/launch/${png.readUInt32BE(16)}x${png.readUInt32BE(20)}.png`);
    }
    expect(new Set(LAUNCH_IMAGES.map(({ media }) => media)).size).toBe(13);
  });

  it("asks for a screen height only where two iPhones share a width", () => {
    const byHeight = LAUNCH_IMAGES.filter(({ media }) => media.includes("device-height"));
    expect(byHeight.map(({ url }) => url)).toEqual(["/images/launch/1242x2208.png", "/images/launch/1242x2688.png"]);
  });

  it("uncovers the page when the splash itself ends, not when one of its parts does", () => {
    openAs({ native: true });
    run(BOOT_SPLASH_START_SCRIPT);
    run(BOOT_SPLASH_HANDOFF_SCRIPT);
    const splash = document.getElementById(BOOT_SPLASH_ID);
    splash?.firstElementChild?.dispatchEvent(new Event("animationend", { bubbles: true }));
    expect(splashing()).toBe(true);
    splash?.dispatchEvent(new Event("animationend", { bubbles: true }));
    expect(splashing()).toBe(false);
  });
});
