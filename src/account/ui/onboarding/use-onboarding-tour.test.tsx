import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useOnboardingTour } from "./use-onboarding-tour";

type Chance = Parameters<typeof useOnboardingTour>[0];

function renderTour(chance: Partial<Chance> = {}) {
  return renderHook((props: Chance) => useOnboardingTour(props), {
    initialProps: { userId: "user-1", ready: true, clear: true, ...chance },
  });
}

describe("useOnboardingTour", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("shows the tour to a new account and counts it as seen at once", () => {
    const { result } = renderTour();

    expect(result.current.showing).toBe(true);
    expect(localStorage.getItem("dividimos_tour_completed_user-1")).toBe("true");
  });

  it("stays away from an account that already had it", () => {
    localStorage.setItem("dividimos_tour_completed_user-1", "true");

    expect(renderTour().result.current.showing).toBe(false);
  });

  it("does not take one account's tour for another's", () => {
    localStorage.setItem("dividimos_tour_completed_user-1", "true");

    expect(renderTour({ userId: "user-2" }).result.current.showing).toBe(true);
  });

  it("stays away while nobody is signed in", () => {
    expect(renderTour({ userId: undefined }).result.current.showing).toBe(false);
  });

  it("waits, unseen, for the screen to load and for an invite to be answered", () => {
    const { result, rerender } = renderTour({ ready: false });
    expect(result.current.showing).toBe(false);

    rerender({ userId: "user-1", ready: true, clear: false });
    expect(result.current.showing).toBe(false);
    expect(localStorage.getItem("dividimos_tour_completed_user-1")).toBeNull();

    rerender({ userId: "user-1", ready: true, clear: true });
    expect(result.current.showing).toBe(true);
  });

  it("waits while a dialog is on the screen and starts once it closes", async () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    document.body.append(dialog);

    const { result } = renderTour();
    expect(result.current.showing).toBe(false);
    expect(localStorage.getItem("dividimos_tour_completed_user-1")).toBeNull();

    dialog.remove();

    await waitFor(() => expect(result.current.showing).toBe(true));
  });

  it("stays on through a refresh in the background", () => {
    const { result, rerender } = renderTour();

    rerender({ userId: "user-1", ready: false, clear: true });

    expect(result.current.showing).toBe(true);
  });

  it("ends for good when the person goes somewhere else", () => {
    const { result, rerender } = renderTour();

    rerender({ userId: "user-1", ready: true, clear: false });
    expect(result.current.showing).toBe(false);
    rerender({ userId: "user-1", ready: true, clear: true });

    expect(result.current.showing).toBe(false);
  });

  it("still ends when the browser refuses to remember it", () => {
    const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota exceeded");
    });
    const { result } = renderTour();
    expect(result.current.showing).toBe(true);

    act(() => result.current.endTour());

    expect(result.current.showing).toBe(false);
    write.mockRestore();
  });
});
