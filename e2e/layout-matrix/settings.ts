export interface LayoutSetting {
  id: string;
  width: number;
  height: number;
  isMobile: boolean;
  hasTouch: boolean;
  colorScheme: "light" | "dark";
  textScale: number;
}

export const DEFAULT_SETTING_ID = "390x844";

export const SETTINGS: readonly LayoutSetting[] = [
  { id: "320x640", width: 320, height: 640, isMobile: true, hasTouch: true, colorScheme: "light", textScale: 1 },
  { id: "390x844", width: 390, height: 844, isMobile: true, hasTouch: true, colorScheme: "light", textScale: 1 },
  { id: "844x390", width: 844, height: 390, isMobile: true, hasTouch: true, colorScheme: "light", textScale: 1 },
  { id: "768x1024", width: 768, height: 1024, isMobile: false, hasTouch: true, colorScheme: "light", textScale: 1 },
  { id: "1280x800", width: 1280, height: 800, isMobile: false, hasTouch: false, colorScheme: "light", textScale: 1 },
  { id: "390x844-dark", width: 390, height: 844, isMobile: true, hasTouch: true, colorScheme: "dark", textScale: 1 },
  {
    id: "390x844-text150",
    width: 390,
    height: 844,
    isMobile: true,
    hasTouch: true,
    colorScheme: "light",
    textScale: 1.5,
  },
];

export function settingById(id: string): LayoutSetting {
  const setting = SETTINGS.find((candidate) => candidate.id === id);
  if (!setting) throw new Error(`Unknown layout setting: ${id}`);
  return setting;
}

export function scaleRootFont(scale: number): void {
  const apply = (): boolean => {
    if (!document.documentElement) return false;
    document.documentElement.style.fontSize = `${scale * 100}%`;
    return true;
  };
  if (apply()) return;
  const pending = new MutationObserver(() => {
    if (apply()) pending.disconnect();
  });
  pending.observe(document, { childList: true });
}
