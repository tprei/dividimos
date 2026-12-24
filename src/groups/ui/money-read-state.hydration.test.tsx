import type * as FramerMotion from "framer-motion";
import { describe, expect, it, vi } from "vitest";
import { collectReducedMotionHydrationErrors } from "@/test/hydration";
import { MoneyReadState } from "./money-read-state";

vi.mock("framer-motion", async (importOriginal) => ({
  ...(await importOriginal<typeof FramerMotion>()),
  useReducedMotion: vi.fn(),
}));

describe("MoneyReadState", () => {
  it("hydrates the card error state for a reduced-motion client without a mismatch", async () => {
    const hydrationErrors = await collectReducedMotionHydrationErrors(() => (
      <MoneyReadState status="error" variant="card" />
    ));

    expect(hydrationErrors).toEqual([]);
  });
});
