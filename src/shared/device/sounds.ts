import { Capacitor, registerPlugin } from "@capacitor/core";

export type SoundName = "brinde" | "cofrinho" | "moeda" | "nota";

interface SoundsPlugin {
  play(options: { name: SoundName }): Promise<void>;
}

export const SOUND_STORAGE_KEY = "sounds";

let plugin: SoundsPlugin | undefined;

export function hasSounds(): boolean {
  return Capacitor.isPluginAvailable("Sounds");
}

export function readSoundPreference(): boolean {
  try {
    return localStorage.getItem(SOUND_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function setSoundPreference(enabled: boolean): void {
  try {
    if (enabled) {
      localStorage.removeItem(SOUND_STORAGE_KEY);
    } else {
      localStorage.setItem(SOUND_STORAGE_KEY, "off");
    }
  } catch {
    return;
  }
}

export function playSound(name: SoundName): void {
  if (!hasSounds() || !readSoundPreference()) return;
  plugin ??= registerPlugin<SoundsPlugin>("Sounds");
  plugin.play({ name }).catch((error: unknown) => {
    console.error("[sounds] play failed:", error);
  });
}
