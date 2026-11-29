import { beforeEach, describe, expect, it } from "vitest";
import {
  clearAllClaimTokens,
  clearClaimToken,
  forgetClaimTokensSealedBefore,
  readClaimToken,
  readClaimTokenEntry,
  writeClaimToken,
  type CachedClaimToken,
} from "./claim-token-cache";

const HOUR = 60 * 60 * 1000;
const future = () => new Date(Date.now() + HOUR).toISOString();
const past = () => new Date(Date.now() - HOUR).toISOString();
const keyless = (token: string): Omit<CachedClaimToken, "expiresAt"> => ({ token, linkKey: null, sealedAt: null });

describe("claim-token-cache", () => {
  const guestId = "guest-1";

  beforeEach(() => {
    window.localStorage.clear();
  });

  it("round-trips a token per guest", () => {
    expect(readClaimToken(guestId)).toBeNull();

    writeClaimToken(guestId, { ...keyless("gst1_abc"), expiresAt: future() });
    expect(readClaimToken(guestId)).toBe("gst1_abc");

    writeClaimToken(guestId, { ...keyless("gst1_def"), expiresAt: future() });
    expect(readClaimToken(guestId)).toBe("gst1_def");
  });

  it("keeps tokens isolated per guest", () => {
    writeClaimToken("guest-1", { ...keyless("gst1_abc"), expiresAt: future() });
    writeClaimToken("guest-2", { ...keyless("gst1_def"), expiresAt: future() });

    expect(readClaimToken("guest-1")).toBe("gst1_abc");
    expect(readClaimToken("guest-2")).toBe("gst1_def");
  });

  it("drops the token on clear and leaves other guests untouched", () => {
    writeClaimToken("guest-1", { ...keyless("gst1_abc"), expiresAt: future() });
    writeClaimToken("guest-2", { ...keyless("gst1_def"), expiresAt: future() });

    clearClaimToken("guest-1");

    expect(readClaimToken("guest-1")).toBeNull();
    expect(readClaimToken("guest-2")).toBe("gst1_def");
  });

  it("clears every cached token and leaves other keys alone", () => {
    writeClaimToken("guest-1", { ...keyless("gst1_abc"), expiresAt: future() });
    writeClaimToken("guest-2", { ...keyless("gst1_def"), expiresAt: future() });
    window.localStorage.setItem("dividimos-theme", "dark");

    clearAllClaimTokens();

    expect(readClaimToken("guest-1")).toBeNull();
    expect(readClaimToken("guest-2")).toBeNull();
    expect(window.localStorage.getItem("dividimos-theme")).toBe("dark");
  });

  it("exposes the link key, expiry and seal alongside the token", () => {
    const entry: CachedClaimToken = {
      token: "gst1_abc",
      linkKey: "K".repeat(43),
      expiresAt: future(),
      sealedAt: { groupId: "g1", epoch: 2 },
    };
    writeClaimToken(guestId, entry);

    expect(readClaimTokenEntry(guestId)).toEqual(entry);
  });

  it("reads an entry stored before claim links carried a key as a keyless link", () => {
    const expiresAt = future();
    window.localStorage.setItem(
      `dividimos:claim-token:${guestId}`,
      JSON.stringify({ token: "gst1_abc", expiresAt }),
    );

    expect(readClaimTokenEntry(guestId)).toEqual({ token: "gst1_abc", linkKey: null, expiresAt, sealedAt: null });
  });

  it("forgets keyed links a rotation passed and keeps the rest", () => {
    const linkKey = "K".repeat(43);
    writeClaimToken("old", { token: "gst1_old", linkKey, expiresAt: future(), sealedAt: { groupId: "g1", epoch: 1 } });
    writeClaimToken("fresh", { token: "gst1_new", linkKey, expiresAt: future(), sealedAt: { groupId: "g1", epoch: 2 } });
    writeClaimToken("other", { token: "gst1_oth", linkKey, expiresAt: future(), sealedAt: { groupId: "g2", epoch: 1 } });
    writeClaimToken("keyless", { ...keyless("gst1_kl"), expiresAt: future() });

    forgetClaimTokensSealedBefore(new Map([["g1", 2]]));

    expect(readClaimToken("old")).toBeNull();
    expect(readClaimToken("fresh")).toBe("gst1_new");
    expect(readClaimToken("other")).toBe("gst1_oth");
    expect(readClaimToken("keyless")).toBe("gst1_kl");
  });

  it("forgets an expired token instead of returning it", () => {
    writeClaimToken(guestId, { ...keyless("gst1_abc"), expiresAt: past() });

    expect(readClaimToken(guestId)).toBeNull();
    expect(window.localStorage.getItem(`dividimos:claim-token:${guestId}`)).toBeNull();
  });

  it("forgets a value written before the expiry was tracked", () => {
    window.localStorage.setItem(`dividimos:claim-token:${guestId}`, "gst1_old");

    expect(readClaimToken(guestId)).toBeNull();
    expect(window.localStorage.getItem(`dividimos:claim-token:${guestId}`)).toBeNull();
  });
});
