import type * as FramerMotion from "framer-motion";
import { describe, expect, it, vi } from "vitest";
import { collectReducedMotionHydrationErrors } from "@/test/hydration";
import { SwipeableArchiveRow } from "./swipeable-archive-row";

vi.mock("framer-motion", async (importOriginal) => ({
  ...(await importOriginal<typeof FramerMotion>()),
  useReducedMotion: vi.fn(),
}));

describe("SwipeableArchiveRow", () => {
  it("hydrates a reduced-motion client without a mismatch", async () => {
    const hydrationErrors = await collectReducedMotionHydrationErrors(() => (
      <SwipeableArchiveRow action="archive" onArchive={vi.fn()} onUnarchive={vi.fn()}>
        <p>Mercado da semana</p>
      </SwipeableArchiveRow>
    ));

    expect(hydrationErrors).toEqual([]);
  });
});
