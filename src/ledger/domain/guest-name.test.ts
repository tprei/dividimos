import { describe, expect, it } from "vitest";
import { newGuestName } from "./guest-name";

describe("the name a new guest is recorded by", () => {
  it("is the one typed while nobody else has it", () => {
    expect(newGuestName(" Ana ", [])).toBe("Ana");
    expect(newGuestName("Ana", ["Bia", "Ana Clara"])).toBe("Ana");
  });

  it("gets the next number when the group already has somebody called that", () => {
    expect(newGuestName("Ana", ["Ana"])).toBe("Ana 2");
    expect(newGuestName("ana", ["Aná", "Ana 2"])).toBe("ana 3");
    expect(newGuestName("Ana Souza", ["Ana Souza"])).toBe("Ana Souza 2");
    expect(newGuestName("Ana 2", ["Ana", "Ana 2"])).toBe("Ana 3");
  });

  it("skips the number a second guest recorded with the same name already shows", () => {
    expect(newGuestName("Ana", ["Ana", "Ana"])).toBe("Ana 3");
    expect(newGuestName("Ana 2", ["Ana", "Ana"])).toBe("Ana 3");
    expect(newGuestName("Ana 2", ["Ana"])).toBe("Ana 2");
  });

  it("fits what a bill can record", () => {
    expect(newGuestName("a".repeat(80), ["a".repeat(80)])).toBe(`${"a".repeat(78)} 2`);
    expect(newGuestName("a".repeat(81), [])).toBe("a".repeat(80));
    expect(newGuestName("a".repeat(81), ["a".repeat(80)])).toBe(`${"a".repeat(78)} 2`);
  });
});
