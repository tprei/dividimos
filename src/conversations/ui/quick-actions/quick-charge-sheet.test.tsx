import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  runBackHandlers,
  __resetBackHandlerStackForTests,
} from "@/shared/device/back-handler";
import type { Person } from "@/people/domain/person";
import { QuickChargeSheet, type QuickChargeSheetProps } from "./quick-charge-sheet";

function createAnchor(): HTMLButtonElement {
  const trigger = document.createElement("button");
  trigger.textContent = "Nova cobrança";
  document.body.appendChild(trigger);
  return trigger;
}

const maria: Person = { id: "u-maria", handle: "maria123", name: "Maria", avatarUrl: null, isBot: false };
const bruno: Person = { id: "u-bruno", handle: "bruno", name: "Bruno Dias", avatarUrl: null, isBot: false };

const defaultProps: QuickChargeSheetProps = {
  people: [maria],
  currentUserHandle: "joao",
  onConfirm: vi.fn(),
  onEdit: vi.fn(),
  onDismiss: vi.fn(),
  onLeavePending: vi.fn(),
  anchor: createAnchor(),
};

function renderSheet(overrides: Partial<QuickChargeSheetProps> = {}) {
  return render(<QuickChargeSheet {...defaultProps} {...overrides} />);
}

describe("QuickChargeSheet", () => {
  it("does not ask who when there is only one person", () => {
    renderSheet();
    expect(screen.queryByRole("radiogroup", { name: "Com quem?" })).toBeNull();
  });

  it("asks who to charge in a group and charges that person", async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    renderSheet({ people: [maria, bruno], onConfirm });

    expect(screen.getByRole("radio", { name: "Maria" })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: "Bruno Dias" }));
    expect(screen.getByText("Cobrar de Bruno Dias")).toBeInTheDocument();
    await user.click(screen.getByLabelText("Adicionar R$10"));
    await user.click(screen.getByTestId("quick-charge-confirm"));

    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        amountCents: 1000,
        payerHandle: "SELF",
        participants: [{ spokenName: "bruno", matchedHandle: "bruno", confidence: "high" }],
      }),
      bruno,
    );
  });

  it("defaults payer to self", () => {
    renderSheet();

    const selfBtn = screen.getByTestId("quick-charge-payer-self");
    expect(selfBtn.className).toContain("border-primary");
  });

  it("toggles payer when clicking counterparty", async () => {
    const user = userEvent.setup();
    renderSheet();

    await user.click(screen.getByTestId("quick-charge-payer-other"));

    const otherBtn = screen.getByTestId("quick-charge-payer-other");
    expect(otherBtn.className).toContain("border-primary");
    expect(otherBtn.className).toContain("bg-primary/10");
  });

  it("disables confirm button when amount is zero", () => {
    renderSheet();

    expect(screen.getByTestId("quick-charge-confirm")).toBeDisabled();
  });

  it("enables confirm after entering an amount via quick add", async () => {
    const user = userEvent.setup();
    renderSheet();

    await user.click(screen.getByLabelText("Adicionar R$10"));

    expect(screen.getByTestId("quick-charge-confirm")).toBeEnabled();
  });

  it("calls onConfirm with ChatExpenseResult when confirmed", async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    renderSheet({ onConfirm });

    await user.click(screen.getByLabelText("Adicionar R$50"));
    await user.click(screen.getByTestId("quick-charge-confirm"));

    expect(onConfirm).toHaveBeenCalledOnce();
    const result = onConfirm.mock.calls[0][0];
    expect(result.amountCents).toBe(5000);
    expect(result.expenseType).toBe("single_amount");
    expect(result.splitType).toBe("equal");
    expect(result.payerHandle).toBe("SELF");
    expect(result.confidence).toBe("high");
    expect(result.participants).toEqual([
      { spokenName: "maria123", matchedHandle: "maria123", confidence: "high" },
    ]);
  });

  it("never records an amount other than the one typed", async () => {
    const onConfirm = vi.fn();
    const onEdit = vi.fn();
    const user = userEvent.setup();
    renderSheet({ onConfirm, onEdit });
    const amount = screen.getByTestId("quick-charge-amount");

    await user.type(amount, "12,500");
    expect(amount).toHaveValue("12,500");
    await user.click(screen.getByTestId("quick-charge-confirm"));
    await user.click(screen.getByTestId("quick-charge-edit"));

    expect(onConfirm).not.toHaveBeenCalled();
    expect(onEdit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("Escreva assim: 10,50. O máximo é R$ 999.999,99.");
    expect(screen.getByTestId("quick-charge-description")).toHaveValue("");

    await user.clear(amount);
    await user.type(amount, "125,00");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("quick-charge-confirm"));

    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onConfirm.mock.calls[0][0].amountCents).toBe(12500);
  });

  it("does not keep the old amount when a pasted one cannot be read", async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    renderSheet({ onConfirm });
    const amount = screen.getByTestId<HTMLInputElement>("quick-charge-amount");

    await user.click(screen.getByLabelText("Adicionar R$50"));
    await user.click(amount);
    amount.select();
    await user.paste("-R$ 1.347,83");
    expect(amount).toHaveValue("-R$ 1.347,83");
    await user.click(screen.getByTestId("quick-charge-confirm"));

    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("sets payerHandle to counterparty when payer toggled", async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    renderSheet({ onConfirm });

    await user.click(screen.getByLabelText("Adicionar R$10"));
    await user.click(screen.getByTestId("quick-charge-payer-other"));
    await user.click(screen.getByTestId("quick-charge-confirm"));

    expect(onConfirm.mock.calls[0][0].payerHandle).toBe("maria123");
  });

  it("shows 'Devo a' header and 'Registrar' confirm text when counterparty paid", async () => {
    const user = userEvent.setup();
    renderSheet();

    expect(screen.getByText("Cobrar de Maria")).toBeInTheDocument();
    expect(screen.getByTestId("quick-charge-confirm")).toHaveTextContent("Cobrar");

    await user.click(screen.getByTestId("quick-charge-payer-other"));

    expect(screen.queryByText("Cobrar de Maria")).not.toBeInTheDocument();
    expect(screen.getByText("Devo a Maria")).toBeInTheDocument();
    expect(screen.getByTestId("quick-charge-confirm")).toHaveTextContent("Registrar");
  });

  it("generates an owed-direction description when counterparty paid", async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    renderSheet({ onConfirm });

    await user.click(screen.getByTestId("quick-charge-payer-other"));
    await user.click(screen.getByLabelText("Adicionar R$10"));
    await user.click(screen.getByTestId("quick-charge-confirm"));

    const title: string = onConfirm.mock.calls[0][0].title;
    expect(title).toContain("Cobrança");
    expect(title).toContain("Maria");
    // "de Maria" (charged FROM Maria — I owe her), never "para Maria"
    // (charged TO Maria — she owes me), for this direction.
    expect(title).toContain("de Maria");
    expect(title).not.toContain("para Maria");
  });

  it("calls onEdit when edit button clicked", async () => {
    const onEdit = vi.fn();
    const user = userEvent.setup();
    renderSheet({ onEdit });

    await user.click(screen.getByLabelText("Adicionar R$5"));
    await user.click(screen.getByTestId("quick-charge-edit"));

    expect(onEdit).toHaveBeenCalledOnce();
    expect(onEdit.mock.calls[0][0].amountCents).toBe(500);
  });

  it("dismisses an empty charge with Escape", async () => {
    const onDismiss = vi.fn();
    const user = userEvent.setup();
    renderSheet({ onDismiss });

    await user.keyboard("{Escape}");

    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("uses auto-generated description by default", async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    renderSheet({ onConfirm });

    await user.click(screen.getByLabelText("Adicionar R$10"));
    await user.click(screen.getByTestId("quick-charge-confirm"));

    expect(onConfirm.mock.calls[0][0].title).toContain("Cobrança");
    expect(onConfirm.mock.calls[0][0].title).toContain("Maria");
  });

  it("uses custom description when edited", async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    renderSheet({ onConfirm });

    const descInput = screen.getByTestId("quick-charge-description");
    fireEvent.change(descInput, { target: { value: "Pizza" } });
    await user.click(screen.getByLabelText("Adicionar R$10"));
    await user.click(screen.getByTestId("quick-charge-confirm"));

    expect(onConfirm.mock.calls[0][0].title).toBe("Pizza");
  });

  beforeEach(() => {
    __resetBackHandlerStackForTests();
  });

  describe("status states", () => {
    it("shows loading state when confirming", () => {
      renderSheet({ status: "confirming" });

      expect(screen.getByTestId("quick-charge-confirm")).toBeDisabled();
      expect(screen.getByTestId("quick-charge-edit")).toBeDisabled();
      expect(screen.getByTestId("quick-charge-confirm")).toHaveTextContent("Enviando…");
      expect(screen.getByTestId("quick-charge-sheet")).toHaveAttribute("aria-busy", "true");
    });


    it("consumes back navigation without dismissing during confirming status", () => {
      const onDismiss = vi.fn();
      renderSheet({ status: "confirming", onDismiss });

      runBackHandlers();
      expect(onDismiss).not.toHaveBeenCalled();
    });

    it("renders Cobrado! and success styling when status is confirmed and payer is self", () => {
      renderSheet({ status: "confirmed" });

      const confirmBtn = screen.getByTestId("quick-charge-confirm");
      expect(confirmBtn).toBeDisabled();
      expect(confirmBtn).toHaveTextContent("Cobrado!");
    });

    it("renders Registrado! and success styling when status is confirmed and payer is other", async () => {
      const user = userEvent.setup();
      const { rerender } = renderSheet({ status: "idle" });
      await user.click(screen.getByTestId("quick-charge-payer-other"));
      rerender(<QuickChargeSheet {...defaultProps} status="confirmed" />);

      const confirmBtn = screen.getByTestId("quick-charge-confirm");
      expect(confirmBtn).toBeDisabled();
      expect(confirmBtn).toHaveTextContent("Registrado!");
    });

    it("shows pending state after 15s with charge wording and exits via onLeavePending", () => {
      vi.useFakeTimers();
      try {
        const onDismiss = vi.fn();
        const onLeavePending = vi.fn();
        renderSheet({ status: "confirming", onDismiss, onLeavePending });

        expect(screen.queryByTestId("quick-charge-pending")).not.toBeInTheDocument();

        act(() => {
          vi.advanceTimersByTime(15000);
        });

        expect(screen.getByTestId("quick-charge-pending")).toBeInTheDocument();
        expect(screen.getByText("Pendente")).toBeInTheDocument();
        expect(
          screen.getByText(/Se a cobrança tiver sido registrada/),
        ).toBeInTheDocument();

        const exitBtn = screen.getByRole("button", { name: "Sair por enquanto" });
        fireEvent.click(exitBtn);
        expect(onLeavePending).toHaveBeenCalledTimes(1);
        expect(onDismiss).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("disables buttons when confirmed", () => {
      renderSheet({ status: "confirmed" });

      expect(screen.getByTestId("quick-charge-confirm")).toBeDisabled();
    });

    it("shows error message when status is error", () => {
      renderSheet({ status: "error", errorMessage: "Algo deu errado" });

      expect(screen.getByTestId("quick-charge-error")).toHaveTextContent("Algo deu errado");
    });

    it("does not show error without message", () => {
      renderSheet({ status: "error" });

      expect(screen.queryByTestId("quick-charge-error")).not.toBeInTheDocument();
    });

    it("locks the charge and keeps confirm enabled while the outcome is unknown", () => {
      renderSheet({
        status: "unknown",
        frozen: {
          title: "Uber",
          amountCents: 2500,
          expenseType: "single_amount",
          splitType: "equal",
          allocations: [],
          items: [],
          participants: [],
          payerHandle: "SELF",
          merchantName: null,
          confidence: "high",
        },
      });

      expect(screen.getByTestId("quick-charge-unknown")).toHaveTextContent(
        "Não sabemos se foi salvo",
      );
      expect(screen.getByTestId("quick-charge-amount")).toBeDisabled();
      expect(screen.getByTestId("quick-charge-edit")).toBeDisabled();
      expect(screen.getByTestId("quick-charge-confirm")).toBeEnabled();
    });
  });

  it("accumulates quick add amounts", async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    renderSheet({ onConfirm });

    await user.click(screen.getByLabelText("Adicionar R$10"));
    await user.click(screen.getByLabelText("Adicionar R$5"));
    await user.click(screen.getByTestId("quick-charge-confirm"));

    expect(onConfirm.mock.calls[0][0].amountCents).toBe(1500);
  });

  it("never moves the amount to someone else when the chosen person leaves", async () => {
    const onConfirm = vi.fn();
    const user = userEvent.setup();
    const view = renderSheet({ people: [maria, bruno], onConfirm });
    await user.click(screen.getByRole("radio", { name: "Bruno Dias" }));
    await user.click(screen.getByLabelText("Adicionar R$50"));

    view.rerender(<QuickChargeSheet {...defaultProps} people={[maria]} onConfirm={onConfirm} />);

    expect(screen.getByTestId("quick-charge-confirm")).toBeDisabled();
    expect(screen.getByRole("radio", { name: "Maria" })).not.toBeChecked();
    expect(onConfirm).not.toHaveBeenCalled();
    await user.click(screen.getByRole("radio", { name: "Maria" }));
    expect(screen.getByTestId("quick-charge-confirm")).toBeEnabled();
  });
});
