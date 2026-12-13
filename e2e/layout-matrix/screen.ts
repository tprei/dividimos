import type { Locator } from "@playwright/test";

export interface Screen {
  id: string;
  ready: Locator;
  open?: () => Promise<void>;
}

export type Visit = (screen: Screen) => Promise<void>;
