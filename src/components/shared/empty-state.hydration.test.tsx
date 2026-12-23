import type * as FramerMotion from "framer-motion";
import { describe, expect, it, vi } from "vitest";
import { Receipt } from "lucide-react";
import { collectReducedMotionHydrationErrors } from "@/test/hydration";
import { EmptyState } from "./empty-state";

vi.mock("framer-motion", async (importOriginal) => ({
  ...(await importOriginal<typeof FramerMotion>()),
  useReducedMotion: vi.fn(),
}));

describe("EmptyState", () => {
  it("hydrates a reduced-motion client without a mismatch", async () => {
    const hydrationErrors = await collectReducedMotionHydrationErrors(() => (
      <EmptyState
        icon={Receipt}
        title="Nenhuma conta"
        description="Crie sua primeira conta para comecar."
      />
    ));

    expect(hydrationErrors).toEqual([]);
  });
});
