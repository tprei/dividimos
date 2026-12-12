import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearLinkAuthHandoff, stageLinkAuthHandoff, takeLinkAuthHandoff, type LinkAuthHandoff } from "./link-auth-handoff";

const invite = { kind: "invite", token: "I".repeat(32), linkKey: "K".repeat(43) } satisfies LinkAuthHandoff;
const claim = { kind: "claim", credential: { token: `gst1_${"C".repeat(43)}`, linkKey: null } } satisfies LinkAuthHandoff;
const maxAge = 30 * 60 * 1000;

beforeEach(() => { vi.stubGlobal("sessionStorage", localStorage); });
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("link auth handoff", () => {
  it("keeps only the last staged link and removes it on a successful take", () => {
    expect(stageLinkAuthHandoff(claim)).toBe(true);
    expect(stageLinkAuthHandoff(invite)).toBe(true);
    expect(sessionStorage.length).toBe(1);
    expect(takeLinkAuthHandoff(invite)).toEqual(invite);
    expect(takeLinkAuthHandoff(invite)).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  it.each([{ kind: "claim" }, { kind: "invite", token: "T".repeat(32) }] as const)(
    "discards an invite on a different destination: $kind", (destination) => {
      stageLinkAuthHandoff(invite);
      expect(takeLinkAuthHandoff(destination)).toBeNull();
      expect(takeLinkAuthHandoff(invite)).toBeNull();
    },
  );

  it.each([-1, maxAge, maxAge + 1])("checks elapsed time (%d ms) at take", (elapsed) => {
    vi.useFakeTimers();
    vi.setSystemTime(maxAge);
    stageLinkAuthHandoff(claim);
    vi.setSystemTime(maxAge + elapsed);
    expect(takeLinkAuthHandoff(claim)).toEqual(elapsed === maxAge ? claim : null);
    expect(sessionStorage.length).toBe(0);
  });

  it.each(["null", "{", JSON.stringify({ version: 1, storedAt: Date.now(), link: { ...invite, linkKey: "invalid" } })])(
    "erases malformed records before returning", (raw) => {
      sessionStorage.setItem("dividimos.link-auth-handoff", raw);
      expect(takeLinkAuthHandoff(invite)).toBeNull();
      expect(sessionStorage.length).toBe(0);
    },
  );

  it("clears join-link keys and the claim handoff but keeps the consumed-claim digest", () => {
    sessionStorage.setItem("dividimos.join-link-key.a", invite.linkKey);
    sessionStorage.setItem("dividimos.join-link-key.b", invite.linkKey);
    sessionStorage.setItem("dividimos.claim.handoff", claim.credential.token);
    sessionStorage.setItem("dividimos.claim.consumed", "digest");
    clearLinkAuthHandoff();
    expect(sessionStorage.length).toBe(1);
    expect(sessionStorage.getItem("dividimos.claim.consumed")).toBe("digest");
  });
});
