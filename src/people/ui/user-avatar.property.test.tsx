import { cleanup, render } from "@testing-library/react";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { propertyConfig } from "@/test/property";
import { UserAvatar } from "./user-avatar";

const LETTERS = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZáéíóúâêôãõçñüÁÉÍÓÚÂÊÔÃÕÇÑÜ"];
const PARTICLES: Record<string, true> = { da: true, de: true, do: true, das: true, dos: true, e: true };
const SURROGATE_PAIR = /[\uD800-\uDBFF][\uDC00-\uDFFF]/g;

const word = fc
  .array(fc.constantFrom(...LETTERS), { minLength: 1, maxLength: 7 })
  .map((chars) => chars.join(""))
  .filter((text) => PARTICLES[text.toLowerCase()] !== true);
const fullName = fc.array(word, { minLength: 1, maxLength: 4 }).map((words) => words.join(" "));
const unicodeName = fc.string({ unit: "grapheme", minLength: 1, maxLength: 12 }).filter((name) => name.trim() !== "");

function expectedInitials(name: string): string {
  const words = name.split(" ");
  const initials = words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0];
  return initials.toLocaleUpperCase("pt-BR");
}

describe("UserAvatar properties", () => {
  it("shows the first two letters of a single word and the first and last initials of several", () => {
    fc.assert(
      fc.property(fullName, (name) => {
        cleanup();
        const { container } = render(<UserAvatar id="u1" name={name} avatarUrl={null} standalone />);
        expect(container.textContent).toBe(expectedInitials(name));
      }),
      propertyConfig(300),
    );
  });

  it("never renders a lone surrogate or an empty badge for any Unicode name", () => {
    fc.assert(
      fc.property(unicodeName, (name) => {
        cleanup();
        const { container } = render(<UserAvatar id="u1" name={name} avatarUrl={null} standalone />);
        const text = container.textContent ?? "";
        expect(text.length).toBeGreaterThan(0);
        expect(text.replace(SURROGATE_PAIR, "")).not.toMatch(/[\uD800-\uDFFF]/);
      }),
      propertyConfig(300),
    );
  });
});
