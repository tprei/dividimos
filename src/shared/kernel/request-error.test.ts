import { afterEach, describe, expect, it, vi } from "vitest";
import {
  REQUEST_ERROR_CODES,
  RequestError,
  codeFromMessage,
  isUnknownOutcome,
  requestErrorMessage,
  logSyncFailure,
} from "./request-error";

describe("errors", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("logs a live sync failure and leaves abandoned requests and session endings out of the log", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const live = new RequestError("network");

    logSyncFailure("[sync] a read failed:", new RequestError("network", { abandoned: true }));
    logSyncFailure("[sync] a read failed:", new RequestError("unauthenticated"));
    logSyncFailure("[sync] a read failed:", new RequestError("session_revoked"));
    logSyncFailure("[sync] a read failed:", new RequestError("account_deleted"));
    logSyncFailure("[sync] a read failed:", live);

    expect(log).toHaveBeenCalledExactlyOnceWith("[sync] a read failed:", live);
  });

  it("network falls back to the offline copy only when the browser reports offline", () => {
    vi.stubGlobal("navigator", { ...navigator, onLine: false });
    expect(requestErrorMessage(new RequestError("network"))).toMatch(/sem conexão/i);

    vi.stubGlobal("navigator", { ...navigator, onLine: true });
    expect(requestErrorMessage(new RequestError("network"))).not.toMatch(/sem conexão/i);
  });

  it("every RequestErrorCode has non-empty copy", () => {
    for (const code of REQUEST_ERROR_CODES) {
      const err = new RequestError(code);
      const copy = requestErrorMessage(err);
      expect(copy).toBeTypeOf("string");
      expect(copy.trim().length).toBeGreaterThan(0);
      expect(err.message).toBe(copy);
    }
  });

  it("codeFromMessage maps a known code", () => {
    expect(codeFromMessage("not_a_member")).toBe("not_a_member");
    expect(codeFromMessage("stale_version")).toBe("stale_version");
    expect(codeFromMessage("unauthenticated")).toBe("unauthenticated");
    expect(codeFromMessage("outstanding_balance")).toBe("outstanding_balance");
    expect(codeFromMessage("no_debt")).toBe("no_debt");
    expect(codeFromMessage("nudge_cooldown")).toBe("nudge_cooldown");
    expect(codeFromMessage("guest_already_claimed")).toBe("guest_already_claimed");
    expect(codeFromMessage("group_has_history")).toBe("group_has_history");
    expect(codeFromMessage("member_excluded")).toBe("member_excluded");
    expect(codeFromMessage("former_member_balance")).toBe("former_member_balance");
    expect(codeFromMessage("invalid_operation")).toBe("invalid_operation");
    expect(codeFromMessage("dm_room_pair_only")).toBe("dm_room_pair_only");
    expect(codeFromMessage("departure_rate_limited")).toBe("departure_rate_limited");
    expect(codeFromMessage("decline_rate_limited")).toBe("decline_rate_limited");
  });

  it("codeFromMessage falls back to unknown for arbitrary text", () => {
    expect(codeFromMessage("random message")).toBe("unknown");
    expect(codeFromMessage("NOT_A_MEMBER")).toBe("unknown");
    expect(codeFromMessage("not_a_member ")).toBe("unknown");
    expect(codeFromMessage("")).toBe("unknown");
    expect(codeFromMessage("invalid_code_not_in_list")).toBe("unknown");
  });

  it("requestErrorMessage returns unknown copy for non-RequestError values", () => {
    const defaultCopy = requestErrorMessage(new RequestError("unknown"));
    expect(requestErrorMessage(new Error("other error"))).toBe(defaultCopy);
    expect(requestErrorMessage("some string")).toBe(defaultCopy);
    expect(requestErrorMessage(null)).toBe(defaultCopy);
    expect(requestErrorMessage(undefined)).toBe(defaultCopy);
  });

  it("isUnknownOutcome is true only where the write may have committed", () => {
    expect(isUnknownOutcome(new Error("boom"))).toBe(true);
    expect(isUnknownOutcome(new RequestError("network"))).toBe(true);
    expect(isUnknownOutcome(new RequestError("unknown"))).toBe(true);
    expect(isUnknownOutcome(new RequestError("invalid_wire"))).toBe(true);
    expect(isUnknownOutcome(new RequestError("write_unconfirmed"))).toBe(true);
    expect(isUnknownOutcome(new RequestError("invalid_payload"))).toBe(false);
    expect(isUnknownOutcome(new RequestError("stale_version"))).toBe(false);
  });

  it("isUnknownOutcome follows the cause of group_created_expense_failed", () => {
    const maybeCommitted = new RequestError("group_created_expense_failed", { cause: new RequestError("network") });
    const refused = new RequestError("group_created_expense_failed", { cause: new RequestError("invalid_payload") });
    expect(isUnknownOutcome(maybeCommitted)).toBe(true);
    expect(isUnknownOutcome(refused)).toBe(false);
  });
});
