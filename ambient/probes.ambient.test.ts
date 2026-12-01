import { describe, expect, it, vi } from "vitest";
import { readAmbientEnv } from "./env";

const env = readAmbientEnv();
const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(env.baseUrl).hostname);

describe("ambient actor configuration", () => {
  it.each([undefined, "not-base64url"])("rejects a missing or malformed seed", (seed) => {
    vi.stubEnv("AMBIENT_BOT_KEY_SEED", seed);
    try {
      expect(readAmbientEnv).toThrow(/AMBIENT_BOT_KEY_SEED/);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("production probes", () => {
  it("serves the app with the configured supabase instance", async () => {
    const res = await fetch(`${env.baseUrl}/auth`);
    expect(res.status).toBe(200);

    const html = await res.text();
    // Match every chunk reference, not just `src=` script tags: preload links
    // point at the same bundles and a src-only regex finds a single file,
    // which would make the assertions below vacuous.
    const paths = [...new Set(html.match(/\/_next\/static\/[A-Za-z0-9_./-]+\.js/g) ?? [])];
    expect(paths.length).toBeGreaterThan(0);

    const chunks = (
      await Promise.all(paths.map((path) => fetch(env.baseUrl + path).then((r) => r.text())))
    ).join("\n");
    // The client bundle must embed the live Supabase ref; a deploy still
    // pointing at the retired project ref must fail this probe.
    expect(chunks).toContain(loopback ? env.supabaseUrl : env.supabaseRef);
    expect(chunks).not.toContain("yqhsqkrxgafrifephppa");
  });

  it.skipIf(loopback)("gets the /auth/popup redirect accepted by google", async () => {
    const url = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${env.googleClientId}&redirect_uri=${encodeURIComponent(`${env.baseUrl}/auth/popup`)}&response_type=id_token&scope=openid%20email%20profile&nonce=probe`;
    const res = await fetch(url, { redirect: "manual" });
    expect(res.status).toBeLessThan(400);

    const location = res.headers.get("location") ?? "";
    const body = res.status >= 300 ? location : await res.text();
    expect(body.length).toBeGreaterThan(0);

    if (res.status >= 300) {
      expect(new URL(location).hostname).toBe("accounts.google.com");
    } else {
      expect(body.toLowerCase()).toContain("google");
    }

    // Catches an OAuth client whose redirect list no longer contains the
    // page Google redirects back to (redirect_uri_mismatch) or a dead client id
    // (invalid_client): Google reports both in the redirect target or body.
    expect(body).not.toContain("redirect_uri_mismatch");
    expect(body).not.toContain("invalid_client");
  });
});
