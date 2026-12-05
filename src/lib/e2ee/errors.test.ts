import { describe, expect, it } from "vitest";

import { E2eeError } from "./errors";

describe("E2eeError", () => {
  it("is an Error carrying the code and message", () => {
    const error = new E2eeError("decrypt_failed", "no");
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("E2eeError");
    expect(error.code).toBe("decrypt_failed");
    expect(error.message).toBe("no");
  });

  it("supports every frozen code", () => {
    const codes = ["decrypt_failed", "bad_signature", "unsupported", "malformed", "locked"] as const;
    for (const code of codes) {
      expect(new E2eeError(code, "x").code).toBe(code);
    }
  });
});
