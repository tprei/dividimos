import { describe, it, expect } from "vitest";
import { dayLabel, fullDate, monthHeading, shortDate } from "./dates";

const today = new Date(2026, 2, 10, 9, 0);

describe("shortDate", () => {
  it("writes day and month, adding the year once it is another one", () => {
    expect(shortDate("2026-12-20", today)).toBe("20 dez");
    expect(shortDate("2025-09-03", today)).toBe("3 set 2025");
  });

  it("keeps a calendar day on its own day and returns what is not a date", () => {
    expect(shortDate("2026-01-01", today)).toBe("1 jan");
    expect(shortDate("invalid", today)).toBe("invalid");
  });
});

describe("fullDate", () => {
  it("writes the whole date out", () => {
    expect(fullDate("2026-09-17")).toBe("17 de setembro de 2026");
  });
});

describe("monthHeading", () => {
  it("names the month, with the year once it is another one", () => {
    expect(monthHeading("2026-01", today)).toBe("Janeiro");
    expect(monthHeading("2025-12", today)).toBe("Dezembro de 2025");
  });
});

describe("dayLabel", () => {
  it("names today and yesterday, across a month too", () => {
    expect(dayLabel(new Date(2026, 2, 10, 23, 59), today)).toBe("Hoje");
    expect(dayLabel(new Date(2026, 2, 9, 0, 1), today)).toBe("Ontem");
    expect(dayLabel(new Date(2026, 1, 28), new Date(2026, 2, 1))).toBe("Ontem");
  });

  it("writes older days out, with the year once it is another one", () => {
    expect(dayLabel(new Date(2026, 2, 8), today)).toBe("8 de março");
    expect(dayLabel(new Date(2025, 11, 31), today)).toBe("31 de dezembro de 2025");
  });
});
