import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { formatBRL, MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { propertyConfig } from "@/test/property";
import { CurrencyInput } from "./currency-input";

const MAX_CENTS: number = MAX_EXPENSE_CENTS;
const TYPED_CHARS = [..."0123456789.,R$ \u00a0-+a"];
const ACCEPTED_BODY = /^(?:\d+|\d*,\d{1,2}|\d{1,3}(?:\.\d{3})*,\d{1,2}|\d{1,3}(?:\.\d{3})+|\d*\.\d{1,2})$/;
const DOT_THOUSANDS_ONLY = /^\d{1,3}(?:\.\d{3})+$/;

type Typed = { text: string; cents: number };

function plainText(cents: number): string {
  return `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")}`;
}

function restingText(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 });
}

function bodyCents(body: string): number {
  if (DOT_THOUSANDS_ONLY.test(body)) return Number(body.replace(/\./g, "")) * 100;
  const separator = body.includes(",") ? "," : ".";
  const [whole, fraction = ""] = body.split(separator);
  return Number(whole.replace(/\./g, "") || "0") * 100 + Number(fraction.padEnd(2, "0"));
}

function committedFor(raw: string, upper: number): number | null {
  if (raw === "") return 0;
  const body = raw.trim().replace(/^R\$/, "").trim();
  if (!ACCEPTED_BODY.test(body)) return null;
  const cents = bodyCents(body);
  return cents <= upper ? cents : null;
}

function shownAfterBlur(raw: string, upper: number): string {
  const cents = committedFor(raw, upper);
  if (cents === null) return raw;
  return cents === 0 ? "" : restingText(cents);
}

const TYPED_FORMS: readonly ((cents: number) => Typed)[] = [
  (cents) => ({ text: formatBRL(cents), cents }),
  (cents) => ({ text: formatBRL(cents).replace(/^R\$\u00a0/, ""), cents }),
  (cents) => ({ text: plainText(cents), cents }),
  (cents) => ({ text: String(Math.floor(cents / 100)), cents: Math.floor(cents / 100) * 100 }),
  (cents) => ({ text: `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`, cents }),
];

const amount = fc.integer({ min: 0, max: MAX_CENTS });
const typedText = fc
  .array(fc.constantFrom(...TYPED_CHARS), { maxLength: 10 })
  .map((chars) => chars.join(""));
const formatted = fc
  .tuple(amount, fc.constantFrom(...TYPED_FORMS))
  .map(([cents, form]) => form(cents).text);
const nearMiss = fc
  .tuple(formatted, fc.integer({ min: 0, max: 12 }), fc.constantFrom(...TYPED_CHARS))
  .map(([text, at, char]) => text.slice(0, at) + char + text.slice(at));
const rawText = fc.oneof(typedText, formatted, nearMiss);

function Controlled({ maxCents, onCommit }: { maxCents?: number; onCommit: (cents: number) => void }) {
  const [cents, setCents] = useState(0);
  return (
    <CurrencyInput
      valueCents={cents}
      maxCents={maxCents}
      onChangeCents={(next) => {
        onCommit(next);
        setCents(next);
      }}
    />
  );
}

describe("CurrencyInput properties", () => {
  it("commits exactly the amounts its grammar accepts under the cap and flags the rest", () => {
    fc.assert(
      fc.property(
        fc.option(amount, { nil: undefined }),
        fc.array(rawText, { minLength: 1, maxLength: 8 }),
        (maxCents, texts) => {
          cleanup();
          const upper = Math.min(maxCents ?? MAX_CENTS, MAX_CENTS);
          const commits: number[] = [];
          render(<Controlled maxCents={maxCents} onCommit={(cents) => commits.push(cents)} />);
          const input = screen.getByRole<HTMLInputElement>("textbox");
          const expected: number[] = [];
          let shown = "";
          for (const raw of texts) {
            shown = raw;
            if (input.value === raw) continue;
            fireEvent.change(input, { target: { value: raw } });
            const cents = committedFor(raw, upper);
            if (cents !== null) expected.push(cents);
            expect(input.value).toBe(raw);
            expect(input.getAttribute("aria-invalid") === "true").toBe(cents === null);
          }
          expect(commits).toEqual(expected);
          fireEvent.blur(input);
          expect(input.value).toBe(shownAfterBlur(shown, upper));
        },
      ),
      propertyConfig(300),
    );
  });

  it("accepts a typed amount exactly when its value is at or under the cap, in every display form", () => {
    fc.assert(
      fc.property(
        amount,
        fc.constantFrom(-1, 0, 1),
        fc.constantFrom(...TYPED_FORMS),
        (cap, delta, form) => {
          cleanup();
          const { text, cents } = form(Math.min(MAX_CENTS, Math.max(0, cap + delta)));
          const commits: number[] = [];
          render(<Controlled maxCents={cap} onCommit={(value) => commits.push(value)} />);
          const input = screen.getByRole<HTMLInputElement>("textbox");
          fireEvent.change(input, { target: { value: text } });
          if (cents <= cap) {
            expect(commits).toEqual([cents]);
            expect(input.getAttribute("aria-invalid")).toBeNull();
          } else {
            expect(commits).toEqual([]);
            expect(input.getAttribute("aria-invalid")).toBe("true");
          }
          fireEvent.blur(input);
          expect(input.value).toBe(cents <= cap ? (cents === 0 ? "" : restingText(cents)) : text);
        },
      ),
      propertyConfig(300),
    );
  });
});
