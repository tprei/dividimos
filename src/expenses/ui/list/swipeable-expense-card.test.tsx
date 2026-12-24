import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SwipeableExpenseCard } from "./swipeable-expense-card";

vi.mock("@/shared/device/haptics", () => ({
  haptics: {
    tap: vi.fn(),
    impact: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    selectionChanged: vi.fn(),
  },
}));

describe("SwipeableExpenseCard", () => {
  const defaultProps = {
    enabled: true,
    onDelete: vi.fn(),
  };

  it("renders children", () => {
    render(
      <SwipeableExpenseCard {...defaultProps}>
        <div>Bill content</div>
      </SwipeableExpenseCard>,
    );

    expect(screen.getByText("Bill content")).toBeInTheDocument();
  });

  it("renders the delete action button when enabled", async () => {
    const user = userEvent.setup();
    render(
      <SwipeableExpenseCard {...defaultProps}>
        <div>Bill content</div>
      </SwipeableExpenseCard>,
    );

    await user.click(screen.getByRole("button", { name: "Mostrar ações da conta" }));
    expect(screen.getByRole("button", { name: /excluir conta/i })).toBeInTheDocument();
  });

  it("shows the Excluir label on the action button", () => {
    render(
      <SwipeableExpenseCard {...defaultProps}>
        <div>Bill content</div>
      </SwipeableExpenseCard>,
    );

    expect(screen.getByText("Excluir")).toBeInTheDocument();
  });

  it("calls onDelete when delete button is clicked", async () => {
    const onDelete = vi.fn();
    const user = userEvent.setup();

    render(
      <SwipeableExpenseCard {...defaultProps} onDelete={onDelete}>
        <div>Bill content</div>
      </SwipeableExpenseCard>,
    );

    await user.click(screen.getByRole("button", { name: "Mostrar ações da conta" }));
    await user.click(screen.getByRole("button", { name: /excluir conta/i }));
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it("renders children directly without actions when disabled", () => {
    render(
      <SwipeableExpenseCard {...defaultProps} enabled={false}>
        <div>Deleted bill</div>
      </SwipeableExpenseCard>,
    );

    expect(screen.getByText("Deleted bill")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /excluir conta/i })).not.toBeInTheDocument();
  });

  it("does not wrap disabled card in swipeable container", () => {
    render(
      <SwipeableExpenseCard {...defaultProps} enabled={false}>
        <div data-testid="child">Content</div>
      </SwipeableExpenseCard>,
    );

    const child = screen.getByTestId("child");
    expect(child.closest(".overflow-hidden")).toBeNull();
  });
});
