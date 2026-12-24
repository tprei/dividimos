import { describe, expect, it } from "vitest";
import { readAmbientEnv } from "./env";

const env = readAmbientEnv();
const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(new URL(env.baseUrl).hostname);

describe("ambient actor configuration", () => {
  const config = {
    AMBIENT_SUPABASE_URL: "http://127.0.0.1:54321/",
    AMBIENT_SUPABASE_ANON_KEY: "fixture-anon",
    AMBIENT_SUPABASE_SERVICE_ROLE_KEY: "fixture-service-role",
    AMBIENT_SUPABASE_JWT_SECRET: "fixture-jwt-secret",
    AMBIENT_BOT_KEY_SEED: "A".repeat(43),
    AMBIENT_BASE_URL: "http://localhost:3000/",
    AMBIENT_GOOGLE_CLIENT_ID: "fixture-google-client",
  };

  it("accepts explicit local origins and a canonical seed", () => {
    const accepted = readAmbientEnv(config);
    expect(accepted.supabaseUrl).toBe("http://127.0.0.1:54321");
    expect(accepted.baseUrl).toBe("http://localhost:3000");
    expect(accepted.botKeySeed).toEqual(new Uint8Array(32));
  });

  it.each([undefined, "not-base64url", "A".repeat(42) + "B"])("rejects a missing or malformed seed", (seed) => {
    expect(() => readAmbientEnv({ ...config, AMBIENT_BOT_KEY_SEED: seed })).toThrow(/AMBIENT_BOT_KEY_SEED/);
  });

  it.each(["invalid-url", "http://user:password@localhost:3000/"])("rejects a bad origin without echoing it", (url) => {
    expect(() => readAmbientEnv({ ...config, AMBIENT_BASE_URL: url })).toThrow(
      /^ambient: AMBIENT_BASE_URL must be an HTTP\(S\) origin$/,
    );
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
    const paths = [...new Set(html.match(/\/_next\/static\/[A-Za-z0-9_.~/-]+\.js/g) ?? [])];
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
