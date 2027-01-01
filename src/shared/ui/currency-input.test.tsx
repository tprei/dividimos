import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { CurrencyInput } from "./currency-input";
import { useState } from "react";

function Wrapper({ initial = 0, maxCents }: { initial?: number; maxCents?: number }) {
  const [cents, setCents] = useState(initial);
  return <CurrencyInput valueCents={cents} onChangeCents={setCents} maxCents={maxCents} data-testid="ci" />;
}

describe("CurrencyInput", () => {
  it.each([
    ["1.234,56", 123456],
    ["1234.5", 123450],
    ["1.234", 123400],
    ["R$ ,5", 50],
    ["", 0],
  ])("reads %j as %i cents", (text, cents) => {
    const onChangeCents = vi.fn();
    render(<CurrencyInput valueCents={1} onChangeCents={onChangeCents} data-testid="ci" />);
    const input = screen.getByTestId("ci");
    fireEvent.change(input, { target: { value: text } });
    expect(onChangeCents).toHaveBeenCalledExactlyOnceWith(cents);
    expect(input).not.toHaveAttribute("aria-invalid");
  });

  it.each(["1,352.68", ",", ".", "R$", "  ", "-1", "10."])("leaves %j unread", (text) => {
    const onChangeCents = vi.fn();
    render(<CurrencyInput valueCents={0} onChangeCents={onChangeCents} data-testid="ci" />);
    const input = screen.getByTestId("ci");
    fireEvent.change(input, { target: { value: text } });
    expect(onChangeCents).not.toHaveBeenCalled();
    expect(input).toHaveValue(text);
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("shows the text its owner kept, and the amount again once the owner lets go of it", () => {
    const field = (unreadText?: string) => (
      <CurrencyInput valueCents={13526} onChangeCents={vi.fn()} unreadText={unreadText} data-testid="ci" />
    );
    const { rerender } = render(field());
    const input = screen.getByTestId("ci");
    expect(input).toHaveValue("135,26");

    rerender(field("135,267"));
    expect(input).toHaveValue("135,267");
    expect(input).toHaveAttribute("aria-invalid", "true");

    rerender(field());
    expect(input).toHaveValue("135,26");
    expect(input).not.toHaveAttribute("aria-invalid");
  });

  it("parses dot decimal 10.50 and 10.5 as 1050 cents identically to 10,50", () => {
    const onChangeCents = vi.fn();
    render(<CurrencyInput valueCents={0} onChangeCents={onChangeCents} data-testid="ci" />);
    const input = screen.getByTestId("ci") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "10.50" } });
    expect(onChangeCents).toHaveBeenLastCalledWith(1050);

    fireEvent.change(input, { target: { value: "10.5" } });
    expect(onChangeCents).toHaveBeenLastCalledWith(1050);

    fireEvent.change(input, { target: { value: "10,50" } });
    expect(onChangeCents).toHaveBeenLastCalledWith(1050);
  });

  it("replaces entire text on select-all without ATM digit shifting", () => {
    const onChangeCents = vi.fn();
    render(<CurrencyInput valueCents={5000} onChangeCents={onChangeCents} data-testid="ci" />);
    const input = screen.getByTestId("ci") as HTMLInputElement;
    expect(input.value).toBe("50,00");

    fireEvent.change(input, { target: { value: "10,50" } });
    expect(onChangeCents).toHaveBeenLastCalledWith(1050);
    expect(input).not.toHaveAttribute("aria-invalid");
  });

  it("rejects malformed grouping 1.23.456 without silent repair", () => {
    const onChangeCents = vi.fn();
    render(<CurrencyInput valueCents={0} onChangeCents={onChangeCents} data-testid="ci" />);
    const input = screen.getByTestId("ci") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "1.23.456" } });
    expect(onChangeCents).not.toHaveBeenCalled();
    expect(input.value).toBe("1.23.456");
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("accepts bare decimals ,50 and .50 as 50 cents", () => {
    const onChangeCents = vi.fn();
    render(<CurrencyInput valueCents={0} onChangeCents={onChangeCents} data-testid="ci" />);
    const input = screen.getByTestId("ci") as HTMLInputElement;

    fireEvent.change(input, { target: { value: ",50" } });
    expect(onChangeCents).toHaveBeenLastCalledWith(50);

    fireEvent.change(input, { target: { value: ".50" } });
    expect(onChangeCents).toHaveBeenLastCalledWith(50);
  });

  it("parses thousands grouping 1.234 and 1.234,56 exactly", () => {
    const onChangeCents = vi.fn();
    render(<CurrencyInput valueCents={0} onChangeCents={onChangeCents} data-testid="ci" />);
    const input = screen.getByTestId("ci") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "1.234" } });
    expect(onChangeCents).toHaveBeenLastCalledWith(123400);

    fireEvent.change(input, { target: { value: "1.234,56" } });
    expect(onChangeCents).toHaveBeenLastCalledWith(123456);
  });

  it("canonicalizes valid text to Brazilian format on blur", () => {
    render(<Wrapper />);
    const input = screen.getByTestId("ci") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "10.5" } });
    expect(input.value).toBe("10.5");
    fireEvent.blur(input);
    expect(input.value).toBe("10,50");
  });

  it("keeps malformed text visible on blur", () => {
    render(<Wrapper />);
    const input = screen.getByTestId("ci") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "10,505" } });
    expect(input.value).toBe("10,505");
    fireEvent.blur(input);
    expect(input.value).toBe("10,505");
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("keeps over-cap text visible on blur without silently reverting", () => {
    render(<Wrapper initial={1000} maxCents={5000} />);
    const input = screen.getByTestId("ci") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "100,00" } });
    expect(input.value).toBe("100,00");
    expect(input).toHaveAttribute("aria-invalid", "true");

    fireEvent.blur(input);
    expect(input.value).toBe("100,00");
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("does not commit an over-cap value and clears it after a valid edit", () => {
    function MaxWrapper() {
      const [cents, setCents] = useState(0);
      return <CurrencyInput valueCents={cents} onChangeCents={setCents} maxCents={5000} data-testid="ci" />;
    }
    render(<MaxWrapper />);
    const input = screen.getByTestId("ci") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "100,00" } });
    expect(input.value).toBe("100,00");
    expect(input).toHaveAttribute("aria-invalid", "true");

    fireEvent.change(input, { target: { value: "30,00" } });
    expect(input.value).toBe("30,00");
    expect(input).not.toHaveAttribute("aria-invalid");
  });

  it("takes the text that was too high once the limit allows it", () => {
    const { rerender } = render(<Wrapper maxCents={3000} />);
    const input = screen.getByTestId("ci");
    fireEvent.change(input, { target: { value: "30,01" } });
    rerender(<Wrapper maxCents={3000} />);
    expect(input).toHaveAttribute("aria-invalid");

    rerender(<Wrapper maxCents={5000} />);
    expect(input).not.toHaveAttribute("aria-invalid");
    fireEvent.blur(input);
    expect(input).toHaveValue("30,01");
  });

  it("never calls onChangeCents for an out-of-range candidate", () => {
    const onChangeCents = vi.fn();
    render(<CurrencyInput valueCents={0} onChangeCents={onChangeCents} maxCents={5000} data-testid="ci" />);
    const input = screen.getByTestId("ci") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "100,00" } });
    expect(onChangeCents).not.toHaveBeenCalled();
  });

  it("restores canonical valid text when the value prop changes externally", () => {
    function MaxWrapper() {
      const [cents, setCents] = useState(1000);
      return (
        <>
          <CurrencyInput valueCents={cents} onChangeCents={setCents} maxCents={5000} data-testid="ci" />
          <button data-testid="reset" onClick={() => setCents(2000)}>
            reset
          </button>
        </>
      );
    }
    render(<MaxWrapper />);
    const input = screen.getByTestId("ci") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "999999,00" } });
    expect(input).toHaveAttribute("aria-invalid", "true");

    fireEvent.click(screen.getByTestId("reset"));
    expect(input.value).toBe("20,00");
    expect(input).not.toHaveAttribute("aria-invalid");
  });

  it("groups thousands until the field is being edited", () => {
    render(<CurrencyInput aria-label="Valor" valueCents={125_000} onChangeCents={vi.fn()} />);
    const input = screen.getByRole("textbox", { name: "Valor" });
    expect(input).toHaveValue("1.250,00");

    fireEvent.focus(input);
    expect(input).toHaveValue("1250,00");

    fireEvent.blur(input);
    expect(input).toHaveValue("1.250,00");
  });
});
