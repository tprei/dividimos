import { describe, expect, it } from "vitest";
import { isSingleUseTarget, resolveDeepLinkTarget } from "./deep-link";

const TOKEN = "gst1_" + "a".repeat(43);
const INVITE = "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6";
const ROOM_ID = "00000000-0000-4000-8000-000000000001";
const ROOM_TOKEN = `armj1_${"A".repeat(43)}~${"A".repeat(43)}`;

describe("resolveDeepLinkTarget", () => {
  describe("dividimos:// scheme", () => {
    it("keeps the authority, landing on the route that exists", () => {
      // /groups/abc is not a route; the app's screens live under /app.
      expect(resolveDeepLinkTarget("dividimos://app/groups/abc")).toBe("/app/groups/abc");
    });

    it("preserves search and hash", () => {
      expect(resolveDeepLinkTarget("dividimos://app/bill?id=42#summary")).toBe(
        "/app/bill?id=42#summary",
      );
    });

    it("opens a bare authority at its own root", () => {
      expect(resolveDeepLinkTarget("dividimos://app")).toBe("/app");
    });

    it("resolves an invite through the join authority", () => {
      expect(resolveDeepLinkTarget(`dividimos://join/${INVITE}`)).toBe(`/join/${INVITE}`);
    });

    it("rejects an authority this app does not serve", () => {
      expect(resolveDeepLinkTarget("dividimos://x////evil.com/path")).toBeNull();
      expect(resolveDeepLinkTarget("dividimos://x/\\evil")).toBeNull();
    });

    it("rejects a claim credential in the custom scheme", () => {
      expect(resolveDeepLinkTarget(`dividimos://claim#${TOKEN}`)).toBeNull();
    });

    it("rejects a room credential in the custom scheme", () => {
      expect(resolveDeepLinkTarget(`dividimos://room/${ROOM_ID}#${ROOM_TOKEN}`)).toBeNull();
    });
  });

  describe("https://www.dividimos.ai", () => {
    it("resolves a strict-fragment /claim link", () => {
      expect(
        resolveDeepLinkTarget(`https://www.dividimos.ai/claim#${TOKEN}`),
      ).toBe(`/claim#${TOKEN}`);
    });

    it("keeps the link key of a keyringed group's claim link", () => {
      const linkKey = "Q".repeat(43);
      expect(resolveDeepLinkTarget(`https://www.dividimos.ai/claim#${TOKEN}~${linkKey}`)).toBe(
        `/claim#${TOKEN}~${linkKey}`,
      );
    });

    it("rejects a path-style /claim/<uuid> link", () => {
      expect(
        resolveDeepLinkTarget("https://www.dividimos.ai/claim/550e8400-e29b-41d4-a716-446655440000"),
      ).toBeNull();
    });

    it("rejects a /claim with a malformed fragment", () => {
      expect(resolveDeepLinkTarget("https://www.dividimos.ai/claim#not-a-token")).toBeNull();
    });

    it("rejects a /claim with no fragment", () => {
      expect(resolveDeepLinkTarget("https://www.dividimos.ai/claim")).toBeNull();
    });

    it("resolves a strict-fragment room link", () => {
      expect(
        resolveDeepLinkTarget(
          `https://www.dividimos.ai/room/${ROOM_ID}#${ROOM_TOKEN}`,
        ),
      ).toBe(`/room/${ROOM_ID}#${ROOM_TOKEN}`);
    });

    it("opens a bare room link so a member reaches the room by account", () => {
      expect(resolveDeepLinkTarget(`https://www.dividimos.ai/room/${ROOM_ID}`)).toBe(
        `/room/${ROOM_ID}`,
      );
    });

    it("rejects malformed room links instead of using the generic redirect", () => {
      expect(resolveDeepLinkTarget("https://www.dividimos.ai/room/not-a-room")).toBeNull();
      expect(resolveDeepLinkTarget(`https://www.dividimos.ai/room/${ROOM_ID}/extra`)).toBeNull();
      expect(resolveDeepLinkTarget(`https://www.dividimos.ai/room/${ROOM_ID}?invite=1`)).toBeNull();
      expect(
        resolveDeepLinkTarget(
          `https://www.dividimos.ai/room/${ROOM_ID}#not-a-token`,
        ),
      ).toBeNull();
      expect(
        resolveDeepLinkTarget(
          `https://www.dividimos.ai/room/${ROOM_ID}?leak=1#${ROOM_TOKEN}`,
        ),
      ).toBeNull();
    });

    it("resolves a verified invite link", () => {
      expect(resolveDeepLinkTarget(`https://www.dividimos.ai/join/${INVITE}`)).toBe(
        `/join/${INVITE}`,
      );
    });

    it("keeps the link key fragment of a keyringed group's invite", () => {
      const linkKey = "Q".repeat(43);
      expect(resolveDeepLinkTarget(`https://www.dividimos.ai/join/${INVITE}#${linkKey}`)).toBe(
        `/join/${INVITE}#${linkKey}`,
      );
    });

    it.each(["/join/a1B2c3D4#AAECAwQFBgcICQoLDA0ODw", "/claim#AAECAwQFBgcICQoLDA0ODw"])("opens the short link %s", (path) => {
      expect(resolveDeepLinkTarget(`https://www.dividimos.ai${path}`)).toBe(path);
    });

    it("rejects an invite link whose token is not an invite token", () => {
      expect(resolveDeepLinkTarget("https://www.dividimos.ai/join/tok?from=email")).toBeNull();
      expect(resolveDeepLinkTarget("https://www.dividimos.ai/join/")).toBeNull();
    });

    it("rejects a different host", () => {
      expect(resolveDeepLinkTarget(`https://evil.com/claim#${TOKEN}`)).toBeNull();
    });

    it("rejects http (downgraded)", () => {
      expect(resolveDeepLinkTarget(`http://www.dividimos.ai/claim#${TOKEN}`)).toBeNull();
    });
  });

  describe("hostile schemes", () => {
    it("rejects javascript:", () => {
      expect(resolveDeepLinkTarget("javascript:alert(1)")).toBeNull();
    });

    it("rejects data:", () => {
      expect(resolveDeepLinkTarget("data:text/html,<script>alert(1)</script>")).toBeNull();
    });

    it("rejects file:", () => {
      expect(resolveDeepLinkTarget("file:///etc/passwd")).toBeNull();
    });

    it("rejects mailto:", () => {
      expect(resolveDeepLinkTarget("mailto:victim@example.com")).toBeNull();
    });
  });

  describe("single-use targets", () => {
    it("consumes room fragments once without broadening malformed room paths", () => {
      expect(isSingleUseTarget(`/room/${ROOM_ID}#${ROOM_TOKEN}`)).toBe(true);
      expect(isSingleUseTarget(`/room/${ROOM_ID}#bad`)).toBe(false);
      expect(isSingleUseTarget(`/room/${ROOM_ID}`)).toBe(false);
    });
  });

  describe("malformed input", () => {
    it("returns null for non-URL strings", () => {
      expect(resolveDeepLinkTarget("not a url")).toBeNull();
      expect(resolveDeepLinkTarget("")).toBeNull();
    });
  });
});
