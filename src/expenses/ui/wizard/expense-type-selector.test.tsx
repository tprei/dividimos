import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ExpenseTypeSelector } from "./expense-type-selector";

describe("ExpenseTypeSelector", () => {
  it("renders both bill type options", () => {
    render(<ExpenseTypeSelector onSelect={vi.fn()} />);

    expect(screen.getByText("Valor único")).toBeInTheDocument();
    expect(screen.getByText("Vários itens")).toBeInTheDocument();
  });


  it("calls onSelect with 'single_amount' when first option clicked", async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<ExpenseTypeSelector onSelect={onSelect} />);

    // motion.button renders as <button>, find by text content
    const btn = screen.getByText("Valor único").closest("button");
    expect(btn).not.toBeNull();
    await user.click(btn!);
    expect(onSelect).toHaveBeenCalledWith("single_amount");
  });

  it("calls onSelect with 'itemized' when second option clicked", async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<ExpenseTypeSelector onSelect={onSelect} />);

    const btn = screen.getByText("Vários itens").closest("button");
    expect(btn).not.toBeNull();
    await user.click(btn!);
    expect(onSelect).toHaveBeenCalledWith("itemized");
  });

  describe("scan receipt option", () => {
    it("does not render scan option when onScanReceipt is not provided", () => {
      render(<ExpenseTypeSelector onSelect={vi.fn()} />);

      expect(screen.queryByText("Escanear nota")).not.toBeInTheDocument();
    });

    it("renders scan option when onScanReceipt is provided", () => {
      render(
        <ExpenseTypeSelector onSelect={vi.fn()} onScanReceipt={vi.fn()} />,
      );

      expect(screen.getByText("Escanear nota")).toBeInTheDocument();
    });

    it("calls onScanReceipt when scan option is clicked", async () => {
      const onScanReceipt = vi.fn();
      const user = userEvent.setup();
      render(
        <ExpenseTypeSelector onSelect={vi.fn()} onScanReceipt={onScanReceipt} />,
      );

      const btn = screen.getByText("Escanear nota").closest("button");
      expect(btn).not.toBeNull();
      await user.click(btn!);
      expect(onScanReceipt).toHaveBeenCalledOnce();
    });

    it("does not call onSelect when scan option is clicked", async () => {
      const onSelect = vi.fn();
      const user = userEvent.setup();
      render(
        <ExpenseTypeSelector onSelect={onSelect} onScanReceipt={vi.fn()} />,
      );

      const btn = screen.getByText("Escanear nota").closest("button");
      await user.click(btn!);
      expect(onSelect).not.toHaveBeenCalled();
    });
  });


  describe("voice expense option", () => {
    it("does not render voice option when onVoiceExpense is not provided", () => {
      render(<ExpenseTypeSelector onSelect={vi.fn()} />);
      expect(screen.queryByText("Falar conta")).not.toBeInTheDocument();
    });

    it("renders voice option when onVoiceExpense is provided", () => {
      render(
        <ExpenseTypeSelector onSelect={vi.fn()} onVoiceExpense={vi.fn()} />,
      );
      expect(screen.getByText("Falar conta")).toBeInTheDocument();
    });

    it("calls onVoiceExpense when voice option is clicked", async () => {
      const onVoiceExpense = vi.fn();
      const user = userEvent.setup();
      render(
        <ExpenseTypeSelector onSelect={vi.fn()} onVoiceExpense={onVoiceExpense} />,
      );
      const btn = screen.getByText("Falar conta").closest("button");
      expect(btn).not.toBeNull();
      await user.click(btn!);
      expect(onVoiceExpense).toHaveBeenCalledOnce();
    });

    it("does not call onSelect when voice option is clicked", async () => {
      const onSelect = vi.fn();
      const user = userEvent.setup();
      render(
        <ExpenseTypeSelector onSelect={onSelect} onVoiceExpense={vi.fn()} />,
      );
      const btn = screen.getByText("Falar conta").closest("button");
      await user.click(btn!);
      expect(onSelect).not.toHaveBeenCalled();
    });
  });
});
