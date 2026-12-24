import { cleanup, render } from "@testing-library/react";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { propertyConfig } from "@/test/property";
import { Money } from "./money";

const MAX_CENTS: number = MAX_EXPENSE_CENTS;
const amount = fc.integer({ min: -MAX_CENTS, max: MAX_CENTS });

function brlMagnitude(cents: number): string {
  const magnitude = Math.abs(cents);
  const reais = String(Math.floor(magnitude / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `R$\u00a0${reais},${String(magnitude % 100).padStart(2, "0")}`;
}

function signOf(cents: number): string {
  if (cents < 0) return "\u2212";
  if (cents > 0) return "+";
  return "";
}

describe("Money properties", () => {
  it("prefixes − to debts and shows the pt-BR magnitude of any amount when unsigned", () => {
    fc.assert(
      fc.property(amount, (cents) => {
        cleanup();
        const { container } = render(<Money cents={cents} />);
        expect(container.textContent).toBe(`${cents < 0 ? "\u2212" : ""}${brlMagnitude(cents)}`);
      }),
      propertyConfig(300),
    );
  });

  it("prefixes − for debts, + for credits and nothing at zero when signed", () => {
    fc.assert(
      fc.property(amount, (cents) => {
        cleanup();
        const { container } = render(<Money cents={cents} signed />);
        expect(container.textContent).toBe(`${signOf(cents)}${brlMagnitude(cents)}`);
      }),
      propertyConfig(300),
    );
  });
});
