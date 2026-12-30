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
} from "./claim-link-storage";

const HOUR = 60 * 60 * 1000;
const future = () => new Date(Date.now() + HOUR).toISOString();
const past = () => new Date(Date.now() - HOUR).toISOString();
const linked = (token: string): Omit<CachedClaimToken, "expiresAt"> => ({
  token,
  linkKey: "K".repeat(43),
  sealedAt: { groupId: "g1", epoch: 1 },
  versionNo: 1,
  generation: 1,
});

describe("claim-token-cache", () => {
  const guestId = "guest-1";
  const owner = "user-a";
  const tokenOf = (id: string, ownerId = owner) => readClaimTokenEntry(id, ownerId)?.token ?? null;

  beforeEach(() => {
    window.localStorage.clear();
  });

  it("round-trips a token per guest", () => {
    expect(tokenOf(guestId)).toBeNull();

    writeClaimToken(guestId, owner, { ...linked("gst1_abc"), expiresAt: future() });
    expect(tokenOf(guestId)).toBe("gst1_abc");

    writeClaimToken(guestId, owner, { ...linked("gst1_def"), expiresAt: future() });
    expect(tokenOf(guestId)).toBe("gst1_def");
  });

  it("keeps tokens isolated per guest", () => {
    writeClaimToken("guest-1", owner, { ...linked("gst1_abc"), expiresAt: future() });
    writeClaimToken("guest-2", owner, { ...linked("gst1_def"), expiresAt: future() });

    expect(tokenOf("guest-1")).toBe("gst1_abc");
    expect(tokenOf("guest-2")).toBe("gst1_def");
  });

  it("reads a token only for the account that wrote it", () => {
    writeClaimToken(guestId, owner, { ...linked("gst1_abc"), expiresAt: future() });

    expect(tokenOf(guestId, "user-b")).toBeNull();
    expect(tokenOf(guestId)).toBe("gst1_abc");
  });

  it("drops a row that carries no owner", () => {
    window.localStorage.setItem(
      `dividimos:claim-token:${guestId}`,
      JSON.stringify({ ...linked("gst1_abc"), expiresAt: future() }),
    );

    expect(tokenOf(guestId)).toBeNull();
    expect(window.localStorage.getItem(`dividimos:claim-token:${guestId}`)).toBeNull();
  });

  it("drops the token on clear and leaves other guests untouched", () => {
    writeClaimToken("guest-1", owner, { ...linked("gst1_abc"), expiresAt: future() });
    writeClaimToken("guest-2", owner, { ...linked("gst1_def"), expiresAt: future() });

    clearClaimToken("guest-1");

    expect(tokenOf("guest-1")).toBeNull();
    expect(tokenOf("guest-2")).toBe("gst1_def");
  });

  it("clears every cached token and leaves other keys alone", () => {
    writeClaimToken("guest-1", owner, { ...linked("gst1_abc"), expiresAt: future() });
    writeClaimToken("guest-2", owner, { ...linked("gst1_def"), expiresAt: future() });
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
      versionNo: 3,
      generation: 2,
    };
    writeClaimToken(guestId, owner, entry);

    expect(readClaimTokenEntry(guestId, owner)).toEqual(entry);
  });

  it("forgets links a rotation passed and keeps the rest", () => {
    const linkKey = "K".repeat(43);
    writeClaimToken("old", owner, {
      token: "gst1_old",
      linkKey,
      expiresAt: future(),
      sealedAt: { groupId: "g1", epoch: 1 },
      versionNo: 1,
      generation: 1,
    });
    writeClaimToken("fresh", owner, {
      token: "gst1_new",
      linkKey,
      expiresAt: future(),
      sealedAt: { groupId: "g1", epoch: 2 },
      versionNo: 1,
      generation: 1,
    });
    writeClaimToken("other", owner, {
      token: "gst1_oth",
      linkKey,
      expiresAt: future(),
      sealedAt: { groupId: "g2", epoch: 1 },
      versionNo: 1,
      generation: 1,
    });

    forgetClaimTokensSealedBefore(new Map([["g1", 2]]));

    expect(tokenOf("old")).toBeNull();
    expect(tokenOf("fresh")).toBe("gst1_new");
    expect(tokenOf("other")).toBe("gst1_oth");
  });

  it("forgets an expired token instead of returning it", () => {
    writeClaimToken(guestId, owner, { ...linked("gst1_abc"), expiresAt: past() });

    expect(tokenOf(guestId)).toBeNull();
    expect(window.localStorage.getItem(`dividimos:claim-token:${guestId}`)).toBeNull();
  });

  it("forgets a value that is not a stored link", () => {
    window.localStorage.setItem(`dividimos:claim-token:${guestId}`, "gst1_old");

    expect(tokenOf(guestId)).toBeNull();
    expect(window.localStorage.getItem(`dividimos:claim-token:${guestId}`)).toBeNull();
  });

  it("treats a seal as current only at its group's latest epoch", () => {
    expect(isCurrentSeal({ groupId: "g1", epoch: 2 }, { g1: 2 })).toBe(true);
    expect(isCurrentSeal({ groupId: "g1", epoch: 1 }, { g1: 2 })).toBe(false);
    expect(isCurrentSeal({ groupId: "g1", epoch: 1 }, {})).toBe(false);
  });

  it("is ready only while an account's keys are unlocked", () => {
    expect(readyOwnerId({ status: "ready", userId: "user-a" })).toBe("user-a");
    expect(readyOwnerId({ status: "needs_unlock", userId: "user-a" })).toBeNull();
    expect(readyOwnerId({ status: "ready", userId: null })).toBeNull();
  });

  it("still reads a link saved before version and generation were kept", () => {
    const stored = {
      ownerId: owner,
      token: "gst1_old",
      linkKey: "K".repeat(43),
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      sealedAt: { groupId: "g1", epoch: 1 },
    };
    window.localStorage.setItem(`dividimos:claim-token:${guestId}`, JSON.stringify(stored));

    expect(tokenOf(guestId)).toBe("gst1_old");
  });
});
