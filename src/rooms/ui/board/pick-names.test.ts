import { describe, expect, it } from "vitest";
import { repeatText } from "@/rooms/ui/board/pick-names";

describe("repeatText", () => {
  it.each([
    [{ free: 2, units: 3, wholeLine: true }, "Repetir em todos os 3 itens"],
    [{ free: 1, units: 2, wholeLine: true }, "Repetir nos 2 itens"],
    [{ free: 2, units: 4, wholeLine: false }, "Repetir nos 2 itens livres"],
    [{ free: 1, units: 4, wholeLine: false }, "Repetir no item livre"],
    [{ free: 11, units: 12, wholeLine: true }, "Repetir em todos os 12 itens"],
  ])("words %o as %s", (offer, text) => {
    expect(repeatText(offer)).toBe(text);
  });
});
