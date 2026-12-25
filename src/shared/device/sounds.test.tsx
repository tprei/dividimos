import { beforeEach, describe, expect, it, vi } from "vitest";

const { play, isPluginAvailable } = vi.hoisted(() => ({
  play: vi.fn<(options: { name: string }) => Promise<void>>(),
  isPluginAvailable: vi.fn<(name: string) => boolean>(),
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isPluginAvailable },
  registerPlugin: () => ({ play }),
}));

import { hasSounds, playSound, readSoundPreference, setSoundPreference } from "./sounds";

beforeEach(() => {
  localStorage.clear();
  play.mockReset().mockResolvedValue(undefined);
  isPluginAvailable.mockReset().mockImplementation((name) => name === "Sounds");
});

describe("sounds", () => {
  it("asks the Android app for the named sound", () => {
    playSound("moeda");

    expect(hasSounds()).toBe(true);
    expect(play.mock.calls).toEqual([[{ name: "moeda" }]]);
  });

  it("stays quiet where the app has no sound plugin", () => {
    isPluginAvailable.mockReturnValue(false);

    playSound("moeda");

    expect(hasSounds()).toBe(false);
    expect(play).not.toHaveBeenCalled();
  });

  it("stays quiet after the person turns sounds off, and plays again once they are back on", () => {
    setSoundPreference(false);
    playSound("nota");

    expect(readSoundPreference()).toBe(false);
    expect(play).not.toHaveBeenCalled();

    setSoundPreference(true);
    playSound("nota");

    expect(readSoundPreference()).toBe(true);
    expect(play).toHaveBeenCalledTimes(1);
  });
});
