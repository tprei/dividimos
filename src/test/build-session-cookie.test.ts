import { describe, it, expect } from "vitest";
import { buildSessionCookie } from "../../e2e/session-cookie";

function decodeCookie(cookie: string): Record<string, unknown> {
  const base64 = cookie.replace("base64-", "");
  return JSON.parse(Buffer.from(base64, "base64url").toString());
}

function makeUser(overrides: { refreshToken?: string } = {}): Parameters<typeof buildSessionCookie>[0] {
  return {
    id: "user-123",
    email: "test@example.com",
    accessToken: "access-token-abc",
    refreshToken: "refresh-token-xyz",
    ...overrides,
  };
}

describe("buildSessionCookie", () => {
  it("encodes a base64url session cookie with correct structure", () => {
    const user = makeUser();
    const cookie = buildSessionCookie(user);

    expect(cookie).toMatch(/^base64-/);

    const session = decodeCookie(cookie);
    expect(session.access_token).toBe("access-token-abc");
    expect(session.refresh_token).toBe("refresh-token-xyz");
    expect(session.token_type).toBe("bearer");
    expect(session.expires_in).toBe(3600);
    expect(typeof session.expires_at).toBe("number");
    const user_obj = session.user as { id: string; email: string };
    expect(user_obj.id).toBe("user-123");
    expect(user_obj.email).toBe("test@example.com");
  });

  it("defaults refresh_token to 'noop' when refreshToken is empty string", () => {
    const user = makeUser({ refreshToken: "" });
    const session = decodeCookie(buildSessionCookie(user));
    expect(session.refresh_token).toBe("noop");
  });

  it("preserves 'noop' refresh token from JWT-minted users", () => {
    const user = makeUser({ refreshToken: "noop" });
    const session = decodeCookie(buildSessionCookie(user));
    expect(session.refresh_token).toBe("noop");
  });

  it("preserves a real refresh token when provided", () => {
    const user = makeUser({ refreshToken: "real-refresh-token" });
    const session = decodeCookie(buildSessionCookie(user));
    expect(session.refresh_token).toBe("real-refresh-token");
  });
});
