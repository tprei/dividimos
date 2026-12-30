import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GuideDemo } from "@/rooms/ui/guide/guide-demo";
import { GUIDE_SLIDES } from "@/rooms/ui/guide/guide-slides";
import { stubWebAnimations } from "@/test/web-animations";

stubWebAnimations();

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));

const SEVERAL_LOOPS_MS = 40_000;

function watchAbortListeners() {
  const waiting = new Set<unknown>();
  let most = 0;
  const add = AbortSignal.prototype.addEventListener;
  const remove = AbortSignal.prototype.removeEventListener;
  vi.spyOn(AbortSignal.prototype, "addEventListener").mockImplementation(function (
    this: AbortSignal,
    ...args: Parameters<typeof add>
  ) {
    waiting.add(args[1]);
    most = Math.max(most, waiting.size);
    return add.apply(this, args);
  });
  vi.spyOn(AbortSignal.prototype, "removeEventListener").mockImplementation(function (
    this: AbortSignal,
    ...args: Parameters<typeof remove>
  ) {
    waiting.delete(args[1]);
    return remove.apply(this, args);
  });
  return { most: () => most };
}

describe("useGuidePlay", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("holds one abort listener however long the demo loops, and no timer after it goes away", async () => {
    const listeners = watchAbortListeners();
    const { unmount } = render(<GuideDemo slide={GUIDE_SLIDES.host[3]} playing />);

    await act(() => vi.advanceTimersByTimeAsync(SEVERAL_LOOPS_MS));
    expect(listeners.most()).toBe(1);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
