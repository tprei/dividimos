import { beforeEach, describe, expect, it } from "vitest";
import {
  clearAllClaimTokens,
  clearClaimToken,
  forgetClaimTokensSealedBefore,
  isCurrentSeal,
  readClaimTokenEntry,
  readyOwnerId,
  writeClaimToken,
  type CachedClaimToken,
} from "./claim-token-cache";

const HOUR = 60 * 60 * 1000;
const future = () => new Date(Date.now() + HOUR).toISOString();
const past = () => new Date(Date.now() - HOUR).toISOString();
const keyless = (token: string): Omit<CachedClaimToken, "expiresAt"> => ({ token, linkKey: null, sealedAt: null });

describe("claim-token-cache", () => {
  const guestId = "guest-1";
  const owner = "user-a";
  const tokenOf = (id: string, ownerId = owner) => readClaimTokenEntry(id, ownerId)?.token ?? null;

  beforeEach(() => {
    window.localStorage.clear();
  });

  it("round-trips a token per guest", () => {
    expect(tokenOf(guestId)).toBeNull();

    writeClaimToken(guestId, owner, { ...keyless("gst1_abc"), expiresAt: future() });
    expect(tokenOf(guestId)).toBe("gst1_abc");

    writeClaimToken(guestId, owner, { ...keyless("gst1_def"), expiresAt: future() });
    expect(tokenOf(guestId)).toBe("gst1_def");
  });

  it("keeps tokens isolated per guest", () => {
    writeClaimToken("guest-1", owner, { ...keyless("gst1_abc"), expiresAt: future() });
    writeClaimToken("guest-2", owner, { ...keyless("gst1_def"), expiresAt: future() });

    expect(tokenOf("guest-1")).toBe("gst1_abc");
    expect(tokenOf("guest-2")).toBe("gst1_def");
  });

  it("reads a token only for the account that wrote it", () => {
    writeClaimToken(guestId, owner, { ...keyless("gst1_abc"), expiresAt: future() });

    expect(tokenOf(guestId, "user-b")).toBeNull();
    expect(tokenOf(guestId)).toBe("gst1_abc");
  });

  it("drops a row that carries no owner", () => {
    window.localStorage.setItem(
      `dividimos:claim-token:${guestId}`,
      JSON.stringify({ ...keyless("gst1_abc"), expiresAt: future() }),
    );

    expect(tokenOf(guestId)).toBeNull();
    expect(window.localStorage.getItem(`dividimos:claim-token:${guestId}`)).toBeNull();
  });

  it("drops the token on clear and leaves other guests untouched", () => {
    writeClaimToken("guest-1", owner, { ...keyless("gst1_abc"), expiresAt: future() });
    writeClaimToken("guest-2", owner, { ...keyless("gst1_def"), expiresAt: future() });

    clearClaimToken("guest-1");

    expect(tokenOf("guest-1")).toBeNull();
    expect(tokenOf("guest-2")).toBe("gst1_def");
  });

  it("clears every cached token and leaves other keys alone", () => {
    writeClaimToken("guest-1", owner, { ...keyless("gst1_abc"), expiresAt: future() });
    writeClaimToken("guest-2", owner, { ...keyless("gst1_def"), expiresAt: future() });
    window.localStorage.setItem("dividimos-theme", "dark");

    clearAllClaimTokens();

    expect(tokenOf("guest-1")).toBeNull();
    expect(tokenOf("guest-2")).toBeNull();
    expect(window.localStorage.getItem("dividimos-theme")).toBe("dark");
  });

  it("exposes the link key, expiry and seal alongside the token", () => {
    const entry: CachedClaimToken = {
      token: "gst1_abc",
      linkKey: "K".repeat(43),
      expiresAt: future(),
      sealedAt: { groupId: "g1", epoch: 2 },
    };
    writeClaimToken(guestId, owner, entry);

    expect(readClaimTokenEntry(guestId, owner)).toEqual(entry);
  });

  it("reads an entry stored before claim links carried a key as a keyless link", () => {
    const expiresAt = future();
    window.localStorage.setItem(
      `dividimos:claim-token:${guestId}`,
      JSON.stringify({ ownerId: owner, token: "gst1_abc", expiresAt }),
    );

    expect(readClaimTokenEntry(guestId, owner)).toEqual({ token: "gst1_abc", linkKey: null, expiresAt, sealedAt: null });
  });

  it("forgets keyed links a rotation passed and keeps the rest", () => {
    const linkKey = "K".repeat(43);
    writeClaimToken("old", owner, { token: "gst1_old", linkKey, expiresAt: future(), sealedAt: { groupId: "g1", epoch: 1 } });
    writeClaimToken("fresh", owner, { token: "gst1_new", linkKey, expiresAt: future(), sealedAt: { groupId: "g1", epoch: 2 } });
    writeClaimToken("other", owner, { token: "gst1_oth", linkKey, expiresAt: future(), sealedAt: { groupId: "g2", epoch: 1 } });
    writeClaimToken("keyless", owner, { ...keyless("gst1_kl"), expiresAt: future() });

    forgetClaimTokensSealedBefore(new Map([["g1", 2]]));

    expect(tokenOf("old")).toBeNull();
    expect(tokenOf("fresh")).toBe("gst1_new");
    expect(tokenOf("other")).toBe("gst1_oth");
    expect(tokenOf("keyless")).toBe("gst1_kl");
  });

  it("forgets an expired token instead of returning it", () => {
    writeClaimToken(guestId, owner, { ...keyless("gst1_abc"), expiresAt: past() });

    expect(tokenOf(guestId)).toBeNull();
    expect(window.localStorage.getItem(`dividimos:claim-token:${guestId}`)).toBeNull();
  });

  it("forgets a value written before the expiry was tracked", () => {
    window.localStorage.setItem(`dividimos:claim-token:${guestId}`, "gst1_old");

    expect(tokenOf(guestId)).toBeNull();
    expect(window.localStorage.getItem(`dividimos:claim-token:${guestId}`)).toBeNull();
  });

  it("treats a seal as current only at its group's latest epoch", () => {
    expect(isCurrentSeal(null, {})).toBe(true);
    expect(isCurrentSeal({ groupId: "g1", epoch: 2 }, { g1: 2 })).toBe(true);
    expect(isCurrentSeal({ groupId: "g1", epoch: 1 }, { g1: 2 })).toBe(false);
    expect(isCurrentSeal({ groupId: "g1", epoch: 1 }, {})).toBe(false);
  });

  it("is ready only while an account's keys are unlocked", () => {
    expect(readyOwnerId({ status: "ready", userId: "user-a" })).toBe("user-a");
    expect(readyOwnerId({ status: "needs_unlock", userId: "user-a" })).toBeNull();
    expect(readyOwnerId({ status: "ready", userId: null })).toBeNull();
  });
});
