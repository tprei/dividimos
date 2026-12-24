import { describe, expect, it } from "vitest";
import { attemptAfterFailure, attemptToSend, freshCreateAttempt } from "./create-attempt";
import { LedgerError } from "@/shared/kernel/request-error";

describe("create attempt", () => {
  it("a retry resends the frozen content under the same client id", () => {
    const first = attemptToSend(freshCreateAttempt<string>(), "first");
    const retry = attemptToSend(first, "rebuilt");
    expect(retry).toEqual({ clientId: first.clientId, sent: "first" });
  });

  it("an unknown outcome keeps the attempt; a definitive refusal starts a fresh one", () => {
    const attempt = attemptToSend(freshCreateAttempt<string>(), "payload");
    expect(attemptAfterFailure(attempt, new LedgerError("network"))).toBe(attempt);
    expect(attemptAfterFailure(attempt, new LedgerError("write_unconfirmed"))).toBe(attempt);

    const refused = attemptAfterFailure(attempt, new LedgerError("invalid_payload"));
    expect(refused).not.toBe(attempt);
    expect(refused.sent).toBeNull();
    expect(refused.clientId).not.toBe(attempt.clientId);
  });
});
