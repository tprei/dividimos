import { describe, expect, it } from "vitest";
import { installHintDue, notificationQuiet } from "./prompts";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 6, 1);

describe("mobile prompts", () => {
  it("offers the hint after either milestone even if notifications were declined", () => {
    expect(installHintDue({}, false, false)).toBe(false);
    expect(installHintDue({ notify: NOW }, false, true)).toBe(true);
    expect(installHintDue({}, true, false)).toBe(true);
  });

  it("never repeats the hint or quiets notifications just because installation was declined", () => {
    expect(installHintDue({ install: NOW - 31 * DAY }, true, true)).toBe(false);
    expect(notificationQuiet({ install: NOW }, NOW)).toBe(false);
  });

  it("keeps the account's notification cooldown at 30 days", () => {
    expect(notificationQuiet({ notify: NOW - 29 * DAY }, NOW)).toBe(true);
    expect(notificationQuiet({ notify: NOW - 30 * DAY }, NOW)).toBe(false);
  });
});
