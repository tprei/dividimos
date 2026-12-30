import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { exportPKCS8, generateKeyPair, jwtVerify } from "jose";
import { isIntegrationTestReady } from "@/test/integration-setup";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { createKeyedGroup, lunchExpense, payment } from "@/test/e2ee-actor-fixtures";
import { createE2eeActor, createTestUsers, withPg, type TestUser } from "@/test/integration-helpers";
import { sealServerSecret } from "@/shared/backend/server-secrets";
import { decodeAccountDeletionResponse } from "@/account/domain/account-deletion";

vi.mock("server-only", () => ({}));

const cookieJar: Array<{ name: string; value: string }> = [];

vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [...cookieJar],
    set: () => {},
  }),
}));

// The only injected seam for the committed-RPC-then-Auth-failure case is the
// Auth transport: the real SQL runs, and deleteUser is made to fail exactly
// once before succeeding on the retry.
const authDeleteState = vi.hoisted(() => ({ failNext: false }));

vi.mock("@/shared/backend/supabase-admin", async (importOriginal) => {
  const actual = await importOriginal<{
    createAdminClient: () => ReturnType<typeof import("@/shared/backend/supabase-admin").createAdminClient>;
  }>();
  return {
    createAdminClient: () => {
      const client = actual.createAdminClient();
      const originalDelete = client.auth.admin.deleteUser.bind(client.auth.admin);
      client.auth.admin.deleteUser = async (id: string, shouldSoftDelete?: boolean) => {
        if (authDeleteState.failNext) {
          authDeleteState.failNext = false;
          throw new Error("fetch failed");
        }
        return originalDelete(id, shouldSoftDelete);
      };
      return client;
    },
  };
});

// Imported after the vi.mock factories: the route module must only evaluate
// once the cookie jar exists.
const { POST } = await import("@/app/api/account/delete/route");

// Sign in with Apple revocation fixtures: one server key, a dispatcher that
// fakes only appleid.apple.com and forwards everything else (Supabase) to the
// real fetch, and the stored-credential helpers.
const appleKeys = await generateKeyPair("ES256", { extractable: true });
const applePrivateKeyPem = await exportPKCS8(appleKeys.privateKey);

type AppleRevokePlan = { status: number; body: string } | { throw: true } | null;
let appleRevokePlan: AppleRevokePlan = null;
const revokeRequests: URLSearchParams[] = [];
const realFetch = globalThis.fetch;
const appleAwareFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url === "https://appleid.apple.com/auth/revoke") {
    revokeRequests.push(new URLSearchParams(String(init?.body ?? "")));
    if (appleRevokePlan !== null && "throw" in appleRevokePlan) {
      throw new Error("apple unreachable");
    }
    const body = appleRevokePlan !== null && "body" in appleRevokePlan ? appleRevokePlan.body : null;
    return new Response(body, { status: appleRevokePlan === null ? 200 : appleRevokePlan.status });
  }
  return realFetch(input, init);
};

async function insertAppleCredential(userId: string, refreshToken: string): Promise<void> {
  const appleSubject = `apple-sub-${userId.slice(0, 8)}`;
  const sealed = sealServerSecret({ kind: "apple-refresh", userId, appleSubject }, refreshToken);
  await withPg(async (pg) => {
    await pg.query(
      "insert into public.apple_sign_in_credentials (user_id, apple_subject, refresh_token_encrypted) values ($1, $2, $3)",
      [userId, appleSubject, sealed],
    );
  });
}

async function appleCredentialRowCount(userId: string): Promise<number> {
  return withPg(async (pg) => {
    const result = await pg.query<{ count: number }>(
      "select count(*)::int as count from public.apple_sign_in_credentials where user_id = $1",
      [userId],
    );
    return result.rows[0]?.count ?? 0;
  });
}

async function linkAppleIdentity(userId: string): Promise<void> {
  await withPg(async (pg) => {
    await pg.query(
      `insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
       values ($1, $2, jsonb_build_object('sub', $1::text), 'apple', now(), now(), now())`,
      [`apple-sub-${userId.slice(0, 8)}`, userId],
    );
  });
}

const AUTH_COOKIE_NAME = `sb-${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split(".")[0]}-auth-token`;

function accessTokenExpiry(accessToken: string): number {
  const payloadSegment = accessToken.split(".")[1];
  const payload = JSON.parse(Buffer.from(payloadSegment, "base64url").toString("utf8")) as { exp?: unknown };
  if (typeof payload.exp !== "number") {
    throw new Error("access token carries no exp claim");
  }
  return payload.exp;
}

function actAs(user: TestUser): void {
  if (!user.accessToken || !user.refreshToken) {
    throw new Error(`user ${user.handle} has no sign-in tokens`);
  }
  cookieJar.splice(0, cookieJar.length, {
    name: AUTH_COOKIE_NAME,
    value: `base64-${Buffer.from(
      JSON.stringify({
        access_token: user.accessToken,
        refresh_token: user.refreshToken,
        token_type: "bearer",
        expires_at: accessTokenExpiry(user.accessToken),
      }),
    ).toString("base64url")}`,
  });
}

function clearSession(): void {
  cookieJar.splice(0, cookieJar.length);
}

function deleteRequest(body: unknown): Request {
  return new Request("http://localhost/api/account/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function confirmedDeleteRequest(userId: string): Request {
  return deleteRequest({ confirmation: "EXCLUIR", expectedUserId: userId });
}

async function settledAccount(): Promise<{ leaver: TestUser; groupId: string }> {
  const [leaver, other] = await createTestUsers(2);
  const groupId = await createKeyedGroup({ owner: leaver, accepted: [other], name: "Grupo da exclusão" });
  const [owner, debtor] = await Promise.all([createE2eeActor(leaver), createE2eeActor(other)]);
  await owner.createExpense(lunchExpense(groupId, [leaver.id, other.id]));
  await debtor.recordSettlement(payment({ groupId, fromId: other.id, toUserId: leaver.id, amountCents: 800 }));
  return { leaver, groupId };
}

describe.skipIf(!isIntegrationTestReady)("POST /api/account/delete", () => {
  beforeAll(() => {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
      throw new Error("service role key missing");
    }
    vi.stubEnv("APPLE_TEAM_ID", "TEAM123456");
    vi.stubEnv("APPLE_SIGN_IN_KEY_ID", "KEYID99");
    vi.stubEnv("APPLE_SIGN_IN_PRIVATE_KEY", applePrivateKeyPem);
  });

  afterAll(() => {
    vi.unstubAllEnvs();
  });

  it("requires a session and a confirmation bound to the signed-in account", async () => {
    clearSession();
    const unauthenticated = await POST(confirmedDeleteRequest("11111111-1111-1111-1111-111111111111"));
    expect(unauthenticated.status).toBe(401);
    expect(await unauthenticated.json()).toEqual({ ok: false, code: "unauthenticated" });

    const [leaver] = await createTestUsers(1);
    actAs(leaver);

    const missing = await POST(deleteRequest({}));
    expect(missing.status).toBe(400);
    expect(await missing.json()).toEqual({ ok: false, code: "invalid_argument" });

    const wrongWord = await POST(deleteRequest({ confirmation: "APAGAR", expectedUserId: leaver.id }));
    expect(wrongWord.status).toBe(400);

    const override = await POST(
      deleteRequest({ confirmation: "EXCLUIR", expectedUserId: leaver.id, userId: leaver.id }),
    );
    expect(override.status).toBe(400);

    const notJson = await POST(deleteRequest("não sou json"));
    expect(notJson.status).toBe(400);
  });

  it("leaves both accounts in place when the session changed after confirmation", async () => {
    const [confirmed, signedIn] = await createTestUsers(2);
    actAs(signedIn);
    const response = await POST(confirmedDeleteRequest(confirmed.id));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false, code: "unauthenticated" });

    const profiles = await withPg((pg) =>
      pg.query<{ id: string; deleted_at: string | null }>(
        "select id, deleted_at from public.users where id = any($1::uuid[]) order by id",
        [[confirmed.id, signedIn.id]],
      ),
    );
    expect(profiles.rows).toEqual([confirmed.id, signedIn.id].sort().map((id) => ({ id, deleted_at: null })));
  });

  it("erases an account that still owes and leaves the creditor's fold as it was", async () => {
    const [debtor, creditor] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: creditor, accepted: [debtor], name: "Grupo devendo" });
    const owner = await createE2eeActor(creditor);
    await owner.createExpense(lunchExpense(groupId, [creditor.id, debtor.id]));
    const before = await expectActorsAgree([owner], groupId);
    expect(before.balances).toContainEqual({ kind: "user", participantId: debtor.id, netCents: -800 });

    actAs(debtor);
    const response = await POST(confirmedDeleteRequest(debtor.id));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ ok: true, userId: debtor.id });

    const profile = await withPg(async (pg) => {
      const result = await pg.query<{ deleted_at: string | null; name: string }>(
        "select deleted_at, name from users where id = $1",
        [debtor.id],
      );
      return result.rows[0];
    });
    expect(profile?.deleted_at).not.toBeNull();
    expect(profile?.name).toBe("Conta excluída");
    expect(await expectActorsAgree([owner], groupId)).toEqual(before);
  });

  it("scrubs first, reports auth failure, and completes a retried request", async () => {
    const { leaver } = await settledAccount();
    actAs(leaver);

    authDeleteState.failNext = true;
    const failed = await POST(confirmedDeleteRequest(leaver.id));
    expect(failed.status).toBe(503);
    const failedBody = await failed.json();
    expect(failedBody).toEqual({
      ok: false,
      code: "auth_delete_failed",
      retryable: true,
      userId: leaver.id,
    });

    const scrubbed = await withPg(async (pg) => {
      const result = await pg.query<{ deleted_at: string | null; name: string }>(
        "select deleted_at, name from users where id = $1",
        [leaver.id],
      );
      const authUser = await pg.query("select 1 from auth.users where id = $1", [leaver.id]);
      return {
        deletedAt: result.rows[0]?.deleted_at,
        name: result.rows[0]?.name,
        authRow: authUser.rowCount,
      };
    });
    expect(scrubbed.deletedAt).not.toBeNull();
    expect(scrubbed.name).toBe("Conta excluída");
    expect(scrubbed.authRow).toBe(1);

    const retried = await POST(confirmedDeleteRequest(leaver.id));
    expect(retried.status).toBe(200);
    expect(await retried.json()).toEqual({ ok: true, userId: leaver.id });
  });

  it("never returns success when the RPC fails", async () => {
    const [leaver] = await createTestUsers(1);
    actAs(leaver);

    // The public profile row is gone while the Auth session still resolves:
    // the RPC fails with user_not_found and the route must not report success.
    await withPg(async (pg) => {
      await pg.query("delete from users where id = $1", [leaver.id]);
    });

    const response = await POST(confirmedDeleteRequest(leaver.id));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      ok: false,
      code: "deletion_failed",
      retryable: true,
    });

    const authUser = await withPg(async (pg) => {
      const result = await pg.query("select 1 from auth.users where id = $1", [leaver.id]);
      return result.rowCount;
    });
    expect(authUser).toBe(1);
  });
  it("revokes the Apple authorization, drops the row, then closes access", async () => {
    const { leaver } = await settledAccount();
    await insertAppleCredential(leaver.id, "rt-revoke-main");
    actAs(leaver);
    revokeRequests.length = 0;
    vi.stubGlobal("fetch", appleAwareFetch);
    try {
      const response = await POST(confirmedDeleteRequest(leaver.id));
      expect(response.status).toBe(200);
      expect(await appleCredentialRowCount(leaver.id)).toBe(0);

      expect(revokeRequests).toHaveLength(1);
      const form = revokeRequests[0];
      expect(form.get("token")).toBe("rt-revoke-main");
      expect(form.get("token_type_hint")).toBe("refresh_token");
      expect(form.get("client_id")).toBe("ai.dividimos.app");
      const verifiedSecret = await jwtVerify(form.get("client_secret") ?? "", appleKeys.publicKey);
      expect(verifiedSecret.payload).toMatchObject({
        iss: "TEAM123456",
        sub: "ai.dividimos.app",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("treats an Apple invalid_grant as already revoked and finishes", async () => {
    const { leaver } = await settledAccount();
    await insertAppleCredential(leaver.id, "rt-already-gone");
    actAs(leaver);
    appleRevokePlan = { status: 400, body: JSON.stringify({ error: "invalid_grant" }) };
    vi.stubGlobal("fetch", appleAwareFetch);
    try {
      const response = await POST(confirmedDeleteRequest(leaver.id));
      expect(response.status).toBe(200);
      expect(await appleCredentialRowCount(leaver.id)).toBe(0);
    } finally {
      appleRevokePlan = null;
      vi.unstubAllGlobals();
    }
  });

  it("stops retryably when Apple is unreachable and a retry completes the revocation", async () => {
    const { leaver } = await settledAccount();
    await insertAppleCredential(leaver.id, "rt-retryable");
    actAs(leaver);
    appleRevokePlan = { throw: true };
    vi.stubGlobal("fetch", appleAwareFetch);
    try {
      const failed = await POST(confirmedDeleteRequest(leaver.id));
      expect(failed.status).toBe(503);
      const failedBody = await failed.json();
      expect(decodeAccountDeletionResponse(failedBody)).toEqual({
        ok: false,
        code: "apple_revoke_failed",
        retryable: true,
        userId: leaver.id,
      });

      // The refresh token stays stored and the Auth account was NOT deleted:
      // the retry has to reach the revocation again, not fail on the tombstone.
      expect(await appleCredentialRowCount(leaver.id)).toBe(1);
      const authRows = await withPg(async (pg) => {
        const result = await pg.query<{ count: number }>(
          "select count(*)::int as count from auth.users where id = $1",
          [leaver.id],
        );
        return result.rows[0]?.count ?? 0;
      });
      expect(authRows).toBe(1);

      appleRevokePlan = null;
      const retried = await POST(confirmedDeleteRequest(leaver.id));
      expect(retried.status).toBe(200);
      expect(await appleCredentialRowCount(leaver.id)).toBe(0);
    } finally {
      appleRevokePlan = null;
      vi.unstubAllGlobals();
    }
  });

  it("stops retryably when the Apple server env is missing", async () => {
    const { leaver } = await settledAccount();
    await insertAppleCredential(leaver.id, "rt-no-env");
    actAs(leaver);
    vi.stubEnv("APPLE_TEAM_ID", "");
    vi.stubGlobal("fetch", appleAwareFetch);
    try {
      const response = await POST(confirmedDeleteRequest(leaver.id));
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        ok: false,
        code: "apple_revoke_failed",
        retryable: true,
        userId: leaver.id,
      });
      expect(await appleCredentialRowCount(leaver.id)).toBe(1);
    } finally {
      vi.stubEnv("APPLE_TEAM_ID", "TEAM123456");
      vi.unstubAllGlobals();
    }
  });

  it("refuses before deleting anything when a linked Apple ID has no revocable token", async () => {
    const { leaver } = await settledAccount();
    await linkAppleIdentity(leaver.id);
    actAs(leaver);

    const response = await POST(confirmedDeleteRequest(leaver.id));

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, code: "apple_reauthorization_required" });
    const state = await withPg(async (pg) => {
      const profile = await pg.query<{ deleted_at: string | null }>(
        "select deleted_at from public.users where id = $1",
        [leaver.id],
      );
      const auth = await pg.query<{ deleted_at: string | null }>("select deleted_at from auth.users where id = $1", [
        leaver.id,
      ]);
      return { profile: profile.rows[0]?.deleted_at, auth: auth.rows[0]?.deleted_at };
    });
    expect(state).toEqual({ profile: null, auth: null });
  });

  it("keeps the token and stops retryably when the signing key is unusable", async () => {
    const { leaver } = await settledAccount();
    await insertAppleCredential(leaver.id, "rt-bad-key");
    actAs(leaver);
    revokeRequests.length = 0;
    vi.stubEnv("APPLE_SIGN_IN_PRIVATE_KEY", "-----BEGIN PRIVATE KEY-----\nnot-a-key\n-----END PRIVATE KEY-----");
    vi.stubGlobal("fetch", appleAwareFetch);
    try {
      const response = await POST(confirmedDeleteRequest(leaver.id));

      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        ok: false,
        code: "apple_revoke_failed",
        retryable: true,
        userId: leaver.id,
      });
      expect(await appleCredentialRowCount(leaver.id)).toBe(1);
      expect(revokeRequests).toHaveLength(0);
    } finally {
      vi.stubEnv("APPLE_SIGN_IN_PRIVATE_KEY", applePrivateKeyPem);
      vi.unstubAllGlobals();
    }
  });

  it("keeps the token and stops retryably when the server secret keyset is unavailable", async () => {
    const { leaver } = await settledAccount();
    await insertAppleCredential(leaver.id, "rt-no-keyset");
    actAs(leaver);
    revokeRequests.length = 0;
    const keyset = process.env.SERVER_SECRET_KEYS!;
    vi.stubEnv("SERVER_SECRET_KEYS", "");
    vi.stubGlobal("fetch", appleAwareFetch);
    try {
      const failed = await POST(confirmedDeleteRequest(leaver.id));
      expect(failed.status).toBe(503);
      expect(decodeAccountDeletionResponse(await failed.json())).toEqual({
        ok: false,
        code: "apple_revoke_failed",
        retryable: true,
        userId: leaver.id,
      });
      expect(await appleCredentialRowCount(leaver.id)).toBe(1);
      expect(revokeRequests).toHaveLength(0);

      vi.stubEnv("SERVER_SECRET_KEYS", keyset);
      const retried = await POST(confirmedDeleteRequest(leaver.id));
      expect(retried.status).toBe(200);
      expect(await appleCredentialRowCount(leaver.id)).toBe(0);
      expect(revokeRequests).toHaveLength(1);
    } finally {
      vi.stubEnv("SERVER_SECRET_KEYS", keyset);
      vi.unstubAllGlobals();
    }
  });

  it("drops a stored token that is invalid for its scope and completes the deletion", async () => {
    const { leaver } = await settledAccount();
    await insertAppleCredential(leaver.id, "rt-invalid");
    await withPg((pg) =>
      pg.query("update public.apple_sign_in_credentials set refresh_token_encrypted = $2 where user_id = $1", [
        leaver.id,
        sealServerSecret({ kind: "apple-refresh", userId: leaver.id, appleSubject: "apple-sub-other" }, "rt-invalid"),
      ]),
    );
    actAs(leaver);
    revokeRequests.length = 0;
    vi.stubGlobal("fetch", appleAwareFetch);
    try {
      const response = await POST(confirmedDeleteRequest(leaver.id));
      expect(response.status).toBe(200);
      expect(await appleCredentialRowCount(leaver.id)).toBe(0);
      expect(revokeRequests).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
