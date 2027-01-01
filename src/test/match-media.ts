import { vi } from "vitest";

const originalMatchMedia = window.matchMedia.bind(window);

export function stubMatchMedia(matches: (query: string) => boolean): void {
  vi.spyOn(window, "matchMedia").mockImplementation((query) => {
    const media = originalMatchMedia(query);
    Object.defineProperty(media, "matches", { value: matches(query), configurable: true });
    return media;
  });
}
