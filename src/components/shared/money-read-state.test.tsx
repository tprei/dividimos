import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type * as LockedGroupNoticeModule from "@/components/keys/locked-group-notice";
import { MoneyReadState } from "./money-read-state";

vi.mock("@/components/keys/locked-group-notice", async (importOriginal) => ({
  ...(await importOriginal<typeof LockedGroupNoticeModule>()),
  LockedGroupNotice: ({ variant }: LockedGroupNoticeModule.LockedGroupNoticeProps) => (
    <div data-testid="locked-group-notice" data-variant={variant} />
  ),
}));

describe("MoneyReadState", () => {
  it.each(["inline", "card"] as const)("offers Tentar de novo on a %s error only when given onRetry", (variant) => {
    const onRetry = vi.fn();
    const { rerender } = render(<MoneyReadState status="error" variant={variant} />);
    expect(screen.queryByRole("button", { name: "Tentar de novo" })).not.toBeInTheDocument();

    rerender(<MoneyReadState status="error" variant={variant} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it.each(["inline", "card"] as const)("shows the %s retry as pending while it is in flight", (variant) => {
    render(<MoneyReadState status="error" variant={variant} onRetry={vi.fn()} retrying />);
    expect(screen.getByRole("button", { name: "Tentando…" })).toBeDisabled();
  });

  it.each(["inline", "card"] as const)("offers no retry on a %s read that is still loading", (variant) => {
    render(<MoneyReadState status="loading" variant={variant} onRetry={vi.fn()} />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it.each([
    ["inline", "row"],
    ["card", "full"],
  ] as const)("hands a locked %s read to LockedGroupNotice as %s, without a retry", (variant, noticeVariant) => {
    render(<MoneyReadState status="locked" variant={variant} onRetry={vi.fn()} />);
    expect(screen.getByTestId("locked-group-notice")).toHaveAttribute("data-variant", noticeVariant);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
