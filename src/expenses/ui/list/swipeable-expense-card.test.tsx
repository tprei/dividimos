import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SwipeableExpenseCard } from "./swipeable-expense-card";

const defaultProps = {
  enabled: true,
  onDelete: vi.fn(),
};

function renderCard(content: ReactNode, props: Partial<typeof defaultProps> = {}) {
  render(
    <SwipeableExpenseCard {...defaultProps} {...props}>
      {content}
    </SwipeableExpenseCard>,
  );
}

describe("SwipeableExpenseCard", () => {
  it("renders children", () => {
    renderCard(<div>Bill content</div>);

    expect(screen.getByText("Bill content")).toBeInTheDocument();
  });

  it("renders the delete action button when enabled", async () => {
    const user = userEvent.setup();
    renderCard(<div>Bill content</div>);

    await user.click(screen.getByRole("button", { name: "Mostrar ações da conta" }));
    expect(screen.getByRole("button", { name: /excluir conta/i })).toBeInTheDocument();
  });

  it("shows the Excluir label on the action button", () => {
    renderCard(<div>Bill content</div>);

    expect(screen.getByText("Excluir")).toBeInTheDocument();
  });

  it("calls onDelete when delete button is clicked", async () => {
    const onDelete = vi.fn();
    const user = userEvent.setup();

    renderCard(<div>Bill content</div>, { onDelete });

    await user.click(screen.getByRole("button", { name: "Mostrar ações da conta" }));
    await user.click(screen.getByRole("button", { name: /excluir conta/i }));
    expect(onDelete).toHaveBeenCalledOnce();
  });

  it("renders children directly without actions when disabled", () => {
    renderCard(<div>Deleted bill</div>, { enabled: false });

    expect(screen.getByText("Deleted bill")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /excluir conta/i })).not.toBeInTheDocument();
  });

  it("does not wrap disabled card in swipeable container", () => {
    renderCard(<div data-testid="child">Content</div>, { enabled: false });

    const child = screen.getByTestId("child");
    expect(child.closest(".overflow-hidden")).toBeNull();
  });
});
