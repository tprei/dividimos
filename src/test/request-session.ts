import type { TestUser } from "./integration-helpers";

const cookieJar: Array<{ name: string; value: string }> = [];

/** Stands in for `next/headers`. Cookies written back are dropped: no case reads a refreshed session. */
export const requestHeaders = {
  cookies: async () => ({ getAll: () => [...cookieJar], set: () => {} }),
};

function accessTokenExpiry(accessToken: string): number {
  const payloadSegment = accessToken.split(".")[1];
  const payload = JSON.parse(Buffer.from(payloadSegment, "base64url").toString("utf8")) as { exp?: unknown };
  if (typeof payload.exp !== "number") throw new Error("access token carries no exp claim");
  return payload.exp;
}

/** The next requests carry the user's real tokens, encoded the way `@supabase/ssr` writes them. */
export function actAs(user: TestUser): void {
  if (!user.accessToken || !user.refreshToken) throw new Error(`user ${user.handle} has no sign-in tokens`);
  const session = {
    access_token: user.accessToken,
    refresh_token: user.refreshToken,
    token_type: "bearer",
    expires_at: accessTokenExpiry(user.accessToken),
  };
  const project = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split(".")[0];
  cookieJar.splice(0, cookieJar.length, {
    name: `sb-${project}-auth-token`,
    value: `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`,
  });
}

export function clearSession(): void {
  cookieJar.length = 0;
}
