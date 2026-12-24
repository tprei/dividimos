import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Money } from "./money";

describe("Money sign", () => {
  it.each([
    { cents: -4500, signed: false, text: "\u2212R$\u00a045,00" },
    { cents: 4500, signed: false, text: "R$\u00a045,00" },
    { cents: 4500, signed: true, text: "+R$\u00a045,00" },
    { cents: -4500, signed: true, text: "\u2212R$\u00a045,00" },
  ])("renders $cents cents with signed=$signed as $text", ({ cents, signed, text }) => {
    const { container } = render(<Money cents={cents} signed={signed} />);
    expect(container.textContent).toBe(text);
  });
});
