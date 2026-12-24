import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CombineLinesAction, CombineLinesPrompt } from "./combine-lines-prompt";

describe("CombineLinesPrompt", () => {
  it("explains when to combine two orders and lets the host choose either action", async () => {
    const user = userEvent.setup();
    const onCombine = vi.fn();
    const onKeepSeparate = vi.fn();
    render(<CombineLinesPrompt count={2} onCombine={onCombine} onKeepSeparate={onKeepSeparate} />);

    expect(screen.getByRole("heading", { name: "Combinar itens?" })).toBeVisible();
    expect(screen.getByRole("paragraph")).toHaveTextContent(
      "Se as mesmas pessoas dividiram os dois pedidos, combinar facilita; se a divisão for diferente, melhor manter separado.",
    );
    await user.click(screen.getByRole("button", { name: "Combinar" }));
    expect(onCombine).toHaveBeenCalledOnce();
    expect(onKeepSeparate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Manter separado" }));
    expect(onKeepSeparate).toHaveBeenCalledOnce();
    expect(onCombine).toHaveBeenCalledOnce();
  });

  it("names all the orders when there are more than two", () => {
    render(<CombineLinesPrompt count={3} onCombine={vi.fn()} onKeepSeparate={vi.fn()} />);

    expect(screen.getByRole("paragraph")).toHaveTextContent("dividiram os 3 pedidos");
  });
});

describe("CombineLinesAction", () => {
  it("names the order count and combines without repeating the explanation", async () => {
    const user = userEvent.setup();
    const onCombine = vi.fn();
    render(<CombineLinesAction count={2} onCombine={onCombine} />);

    expect(screen.queryByRole("heading", { name: "Combinar itens?" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Combinar os 2 pedidos" }));
    expect(onCombine).toHaveBeenCalledOnce();
  });
});
