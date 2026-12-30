import { describe, expect, it } from "vitest";
import { digitsOf, drawRoomNumber, isRoomNumber } from "./room-number";

describe("a room number", () => {
  it.each([
    [0, "0000"],
    [7, "0007"],
    [4827, "4827"],
    [9999, "9999"],
  ])("is always four digits, so draw %i is %s", (drawn, digits) => {
    expect(drawRoomNumber(() => drawn)).toBe(digits);
    expect(isRoomNumber(digits)).toBe(true);
  });

  it("draws from all ten thousand", () => {
    expect(drawRoomNumber((count) => count - 1)).toBe("9999");
  });

  it.each(["", "482", "48271", "48a7"])("is not %j", (text) => {
    expect(isRoomNumber(text)).toBe(false);
  });

  it("reads the digits out of a pasted text", () => {
    expect(digitsOf(" 48 27\n")).toBe("4827");
  });
});
