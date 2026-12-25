import type { ReactNode } from "react";
import type { ResolvedTheme } from "@/shared/device/theme";
import type { AppState } from "@/store/app-store";

interface ScreenAddress {
  path: string;
  search?: string;
  params?: Record<string, string>;
}

export interface OpeningScreen extends ScreenAddress {
  shell: "opening";
}

export interface RenderedScreen extends ScreenAddress {
  shell: "app" | "none";
  signedOut?: boolean;
  state?: Partial<AppState>;
  answers?: Record<string, unknown>;
  prepare?: () => void;
  render: () => ReactNode;
}

export type Screen = OpeningScreen | RenderedScreen;
export type Screens = Record<string, Screen>;

export const REQUIRED_STATES = ["filled", "empty", "loading"] as const;
export type RequiredState = (typeof REQUIRED_STATES)[number];

export interface NoState {
  none: string;
}

interface PageStates {
  slug: string;
  title: string;
  page: string;
  states: Record<RequiredState, string | NoState>;
  more?: Record<string, string>;
}

export interface SamplePage extends PageStates {
  kind: "sample";
  load: () => Promise<{ screens: Screens }>;
}

export interface ServerPage extends PageStates {
  kind: "server";
  path: string;
}

export type PageScreens = SamplePage | ServerPage;

export interface ScreenEntry {
  ref: string;
  id: string;
  title: string;
  page: PageScreens;
}

export function screenEntries(page: PageScreens): ScreenEntry[] {
  const titles = { ...page.states, ...page.more };
  return Object.entries(titles).flatMap(([id, title]) =>
    typeof title === "string" ? [{ ref: `${page.slug}/${id}`, id, title, page }] : [],
  );
}

export function screenHref({ ref }: ScreenEntry, theme?: ResolvedTheme): string {
  const href = `/design/screen?s=${encodeURIComponent(ref)}`;
  return theme ? `${href}&theme=${theme}` : href;
}
