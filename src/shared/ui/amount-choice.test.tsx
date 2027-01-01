import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/shared/device/haptics", () => ({ haptics: { selectionChanged: vi.fn() } }));

import { AmountChoice } from "./amount-choice";

const NBSP = "\u00a0";

function setup(maxCents = 17238) {
  const onChange = vi.fn();
  const onValidityChange = vi.fn();
  function Harness() {
    const [cents, setCents] = useState(maxCents);
    return (
      <AmountChoice
        maxCents={maxCents}
        valueCents={cents}
        onChange={(next) => {
          onChange(next);
          setCents(next);
        }}
        onValidityChange={onValidityChange}
        tone="negative"
        label="Valor do pagamento"
        leftLabel="Depois disso, faltam"
      />
    );
  }
  render(<Harness />);
  return { onChange, onValidityChange, user: userEvent.setup() };
}

describe("AmountChoice", () => {
  it("shows what everything and half come to before anyone taps", async () => {
    const { onChange, user } = setup();
    expect(screen.getByRole("button", { name: `Tudo R$${NBSP}172,38`, pressed: true })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: `Metade R$${NBSP}86,19` }));

    expect(onChange).toHaveBeenLastCalledWith(8619);
    expect(screen.getByText(/Depois disso, faltam/)).toHaveTextContent("Depois disso, faltam R$ 86,19");
  });

  it("opens the ruler first and the keyboard only from its number", async () => {
    const { onChange, user } = setup();
    expect(screen.queryByRole("slider")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Outro valor" }));
    expect(screen.getByRole("slider", { name: "Valor do pagamento" })).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: `Digitar outro valor, R$${NBSP}172,38` }));
    const field = screen.getByRole("textbox", { name: "Valor do pagamento" });
    expect(field).toHaveFocus();

    await user.keyboard("37,12{Enter}");
    expect(onChange).toHaveBeenLastCalledWith(3712);
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuetext", `R$${NBSP}37,12`);
  });

  it("refuses more than the whole amount and says what the most is", async () => {
    const { onValidityChange, user } = setup();
    await user.click(screen.getByRole("button", { name: "Outro valor" }));
    await user.click(screen.getByRole("button", { name: /^Digitar outro valor/ }));
    await user.keyboard("900");

    expect(onValidityChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole("button", { name: "OK" })).toBeDisabled();
    expect(screen.getByText(/O máximo é/)).toHaveTextContent("O máximo é R$ 172,38");

    await user.keyboard("{Escape}");
    expect(onValidityChange).toHaveBeenLastCalledWith(true);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("goes back to the whole amount when the field is left empty", async () => {
    const { onChange, user } = setup();
    await user.click(screen.getByRole("button", { name: "Outro valor" }));
    await user.click(screen.getByRole("button", { name: /^Digitar outro valor/ }));
    await user.keyboard("{Backspace}");
    await user.click(screen.getByRole("button", { name: "OK" }));

    expect(onChange).toHaveBeenLastCalledWith(17238);
  });

  it("has nothing to offer when nothing is owed, so the person types the amount", async () => {
    const onChange = vi.fn();
    render(
      <AmountChoice
        maxCents={5000}
        wholeCents={0}
        valueCents={0}
        onChange={onChange}
        tone="negative"
        label="Valor do pagamento"
        leftLabel="Depois disso, faltam"
      />,
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText(/O máximo é/)).toHaveTextContent("O máximo é R$ 50,00");

    const field = screen.getByRole("textbox", { name: "Valor do pagamento" });
    expect(field).not.toHaveFocus();
    await userEvent.setup().type(field, "7");
    expect(onChange).toHaveBeenLastCalledWith(700);
  });

  it("starts over at the whole amount when it takes the field away while the text can't be used", async () => {
    const onValidityChange = vi.fn();
    const onChange = vi.fn();
    const choice = (wholeCents: number) => (
      <AmountChoice
        maxCents={5000}
        wholeCents={wholeCents}
        valueCents={9000}
        onChange={onChange}
        onValidityChange={onValidityChange}
        tone="negative"
        label="Valor do pagamento"
        leftLabel="Depois disso, faltam"
      />
    );
    const { rerender, unmount } = render(choice(0));
    const field = screen.getByRole("textbox", { name: "Valor do pagamento" });
    const user = userEvent.setup();
    await user.clear(field);
    await user.type(field, "90");
    expect(onValidityChange).toHaveBeenLastCalledWith(false);

    rerender(choice(2000));
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(onValidityChange).toHaveBeenLastCalledWith(true);
    expect(onChange).toHaveBeenLastCalledWith(2000);

    onValidityChange.mockClear();
    unmount();
    expect(onValidityChange).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("offers no half of a tiny amount", () => {
    setup(150);
    expect(screen.queryByRole("button", { name: /Metade/ })).not.toBeInTheDocument();
  });
});
