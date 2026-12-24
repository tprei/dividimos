import { describe, expect, it } from "vitest";
import { nextPrompt } from "./prompts";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 6, 1);
const BOTH = { notify: true, install: true };

describe("nextPrompt", () => {
  it("offers notifications before installing when neither was closed", () => {
    expect(nextPrompt(BOTH, {}, NOW)).toBe("notify");
  });

  it("offers installing when there is nothing to ask about notifications", () => {
    expect(nextPrompt({ notify: false, install: true }, {}, NOW)).toBe("install");
  });

  it("offers nothing when neither is useful on this device", () => {
    expect(nextPrompt({ notify: false, install: false }, {}, NOW)).toBeNull();
  });

  it("keeps both quiet for 30 days after either was closed", () => {
    expect(nextPrompt(BOTH, { notify: NOW - 29 * DAY }, NOW)).toBeNull();
    expect(nextPrompt(BOTH, { install: NOW - 29 * DAY }, NOW)).toBeNull();
  });

  it("comes back after 30 days with the one the person did not close last", () => {
    expect(nextPrompt(BOTH, { notify: NOW - 30 * DAY }, NOW)).toBe("install");
    expect(nextPrompt(BOTH, { notify: NOW - 61 * DAY, install: NOW - 30 * DAY }, NOW)).toBe("notify");
  });
});
