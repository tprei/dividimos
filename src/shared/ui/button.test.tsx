import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Button } from "@/shared/ui/button";
import { PillButton } from "@/shared/ui/pill-button";

function markState(button: HTMLElement): string | null {
  return button.querySelector('[data-slot="brand-mark"]')?.getAttribute("data-state") ?? null;
}

describe("Button", () => {
  it("says what it is doing and takes no second tap while the action is pending", async () => {
    const onClick = vi.fn();
    const user = userEvent.setup();
    render(
      <Button pending pendingLabel="Salvando…" onClick={onClick}>
        Salvar conta
      </Button>,
    );

    const button = screen.getByRole("button", { name: "Salvando…" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(markState(button)).toBe("working");

    await user.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("keeps its own label when the action has no other wording", () => {
    render(<Button pending>Aceitar</Button>);
    expect(screen.getByRole("button", { name: "Aceitar" })).toBeDisabled();
  });

  it("trades the icon for the mark in an icon button and keeps its name", () => {
    render(
      <Button size="icon" aria-label="Enviar" pending>
        <i data-testid="icon" />
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Enviar" });
    expect(markState(button)).toBe("working");
    expect(screen.queryByTestId("icon")).toBeNull();
  });

  it("shows the check, no longer busy, once the action worked", () => {
    render(
      <Button pending done pendingLabel="Salvando…" doneLabel="Conta salva">
        Salvar conta
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Conta salva" });
    expect(button).toBeDisabled();
    expect(button).not.toHaveAttribute("aria-busy");
  });

  it("morphs one mark from working to done instead of mounting another", () => {
    const { rerender } = render(
      <Button pending pendingLabel="Salvando…">
        Salvar
      </Button>,
    );
    const mark = screen.getByRole("button").querySelector('[data-slot="brand-mark"]');
    rerender(
      <Button done doneLabel="Conta salva">
        Salvar
      </Button>,
    );
    const button = screen.getByRole("button");
    expect(button.querySelector('[data-slot="brand-mark"]')).toBe(mark);
    expect(markState(button)).toBe("done");
  });
});

describe("PillButton", () => {
  it("shows the mark and blocks a second tap while pending", () => {
    render(<PillButton pending>Lembrar</PillButton>);
    const button = screen.getByRole("button", { name: "Lembrar" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(markState(button)).toBe("working");
  });
});
