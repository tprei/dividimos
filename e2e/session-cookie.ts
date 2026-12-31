import type { SeededUser } from "./seed-helper";

export function buildSessionCookie(
  user: Pick<SeededUser, "id" | "email" | "accessToken" | "refreshToken">,
): string {
  const session = {
    access_token: user.accessToken,
    refresh_token: user.refreshToken || "noop",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: user.id, email: user.email },
  };
  const json = JSON.stringify(session);
  return "base64-" + Buffer.from(json).toString("base64url");
}
