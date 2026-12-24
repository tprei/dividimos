import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SavedDataBanner } from "@/shell/ui/frame/saved-data-banner";

function markState(container: HTMLElement): string | null {
  return container.querySelector('[data-slot="brand-mark"]')?.getAttribute("data-state") ?? null;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("SavedDataBanner", () => {
  it("stays out of the way on a normal start", () => {
    const { container, rerender } = render(<SavedDataBanner status="idle" onRetry={() => {}} />);
    rerender(<SavedDataBanner status="loading" onRetry={() => {}} />);
    rerender(<SavedDataBanner status="ready" onRetry={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("frowns, offers a retry and shows the retry at work", async () => {
    const onRetry = vi.fn();
    const { container, rerender } = render(<SavedDataBanner status="error" onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Mostrando dados salvos.");
    expect(markState(container)).toBe("offline");

    await userEvent.setup().click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(onRetry).toHaveBeenCalledOnce();

    rerender(<SavedDataBanner status="loading" onRetry={onRetry} />);
    expect(screen.getByRole("status")).toHaveTextContent("Atualizando…");
    expect(markState(container)).toBe("working");
  });

  it("says the data is current once the retry works, then leaves", () => {
    vi.useFakeTimers();
    const { container, rerender } = render(<SavedDataBanner status="error" onRetry={() => {}} />);
    rerender(<SavedDataBanner status="ready" onRetry={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("Tudo em dia.");
    expect(markState(container)).toBe("done");

    act(() => vi.advanceTimersByTime(2_000));
    expect(container).toBeEmptyDOMElement();
  });
});
