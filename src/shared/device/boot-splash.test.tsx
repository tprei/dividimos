import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOOT_SPLASH_HANDOFF_SCRIPT, BOOT_SPLASH_ID, BOOT_SPLASH_START_SCRIPT } from "@/shared/device/boot-splash";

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

beforeEach(() => {
  nativePromise.mockClear();
  sessionStorage.clear();
  delete document.documentElement.dataset.splash;
  document.body.innerHTML = `<div id="${BOOT_SPLASH_ID}"><i></i></div>`;
});

afterEach(() => {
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
    expect(splashing()).toBe(false);
    expect(nativePromise).toHaveBeenCalledExactlyOnceWith("SplashScreen", "hide", { fadeOutDuration: 200 });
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
