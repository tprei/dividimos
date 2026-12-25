import { describe, it, expect, vi, beforeEach } from "vitest";
import * as z from "zod/mini";
import { createMockSupabase } from "@/test/mock-supabase";

type MockValidationResult =
  | { ok: true; value: unknown }
  | { ok: false; reason: "invalid" | "resolution_failed" };

const MockSubscription = z.object({
  endpoint: z.string(),
  keys: z.custom<unknown>((value) => value !== undefined),
});

const mockValidateWebSubscription = vi.hoisted(() =>
  vi.fn<(value: unknown) => Promise<MockValidationResult>>(async (value) =>
    MockSubscription.safeParse(value).success
      ? { ok: true, value }
      : { ok: false, reason: "invalid" },
  ),
);
vi.mock("@/notifications/server/check-endpoint", () => ({
  validateWebSubscription: mockValidateWebSubscription,
}));

const serverMock = createMockSupabase();
vi.mock("@/shared/backend/supabase-server", () => ({
  createClient: vi.fn(async () => serverMock.client),
}));

const adminMock = createMockSupabase();
vi.mock("@/shared/backend/supabase-admin", () => ({
  createAdminClient: vi.fn(() => adminMock.client),
}));

const mockSeal = vi.fn<(scope: unknown, text: string) => string>(() => "encrypted-blob");
vi.mock("@/shared/backend/server-secrets", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shared/backend/server-secrets")>()),
  sealServerSecret: (scope: unknown, text: string) => mockSeal(scope, text),
}));

const mockEnforceRateLimit = vi.hoisted(() => vi.fn());
vi.mock("@/shared/backend/rate-limit", () => ({
  enforceRateLimit: (...args: unknown[]) => mockEnforceRateLimit(...args),
}));

import { POST } from "./route";
import { AppError } from "@/shared/backend/api-error";
import { ServerSecretError, hashEndpoint } from "@/shared/backend/server-secrets";

const validSubscription = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc",
  keys: {
    p256dh:
      "BCNXu22ndNATY-RZtaeIvbY2I92MODTxto2tmvWhhpTM-FgTfREXkh2l8LyhFkoPOtCnMUE3ultxDvWJtINvgF8",
    auth: "AQEBAQEBAQEBAQEBAQEBAQ",
  },
};
function makeRequest(body?: unknown): Request {
  if (body === undefined) {
    return new Request("http://localhost/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "bad{json",
    });
  }
  return new Request("http://localhost/api/push/subscribe", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/push/subscribe", () => {
  beforeEach(() => {
    serverMock.reset();
    adminMock.reset();
    mockValidateWebSubscription.mockClear();
    mockSeal.mockClear();
    mockSeal.mockReturnValue("encrypted-blob");
    mockEnforceRateLimit.mockReset();
    mockEnforceRateLimit.mockResolvedValue(undefined);
  });

  it("returns 401 when not authenticated", async () => {
    const res = await POST(makeRequest({ subscription: validSubscription }));
    expect(res.status).toBe(401);
  });

  it("returns 400 for invalid JSON", async () => {
    serverMock.setUser({ id: "u1" });
    const res = await POST(makeRequest());
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe("JSON inválido");
  });
  it("returns 400 for primitive JSON without touching storage", async () => {
    serverMock.setUser({ id: "u1" });
    const res = await POST(makeRequest("not an object"));
    expect(res.status).toBe(400);
    expect(adminMock.findCalls("push_subscriptions", "insert")).toHaveLength(0);
  });

  it("returns 400 for non-object JSON bodies without touching storage", async () => {
    serverMock.setUser({ id: "u1" });
    for (const body of [[], null, 42, true]) {
      const res = await POST(makeRequest(body));
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Subscription inválida");
    }
    expect(adminMock.findCalls("push_subscriptions", "insert")).toHaveLength(0);
  });

  it("returns retryable 503 when endpoint DNS cannot be resolved", async () => {
    serverMock.setUser({ id: "u1" });
    mockValidateWebSubscription.mockResolvedValueOnce({
      ok: false,
      reason: "resolution_failed",
    });
    const res = await POST(makeRequest({ subscription: validSubscription }));
    expect(res.status).toBe(503);
    expect(adminMock.findCalls("push_subscriptions", "insert")).toHaveLength(0);
  });

  it("returns 400 when subscription has no endpoint", async () => {
    serverMock.setUser({ id: "u1" });
    const res = await POST(makeRequest({ subscription: { keys: { p256dh: "a", auth: "b" } } }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("inválida");
  });

  it("returns 400 when subscription has no keys", async () => {
    serverMock.setUser({ id: "u1" });
    const res = await POST(makeRequest({ subscription: { endpoint: "https://x.com/sub" } }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain("inválida");
  });

  it("claims the endpoint for the signed-in account", async () => {
    serverMock.setUser({ id: "u1" });
    adminMock.onRpc("claim_push_subscription", { data: { transferred: false } });

    const res = await POST(makeRequest({ subscription: validSubscription }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    const claims = adminMock.findCalls("rpc:claim_push_subscription", "rpc");
    expect(claims).toHaveLength(1);
    expect(claims[0]?.args[1]).toEqual({
      p_user_id: "u1",
      p_channel: "web",
      p_endpoint_digest: hashEndpoint(validSubscription.endpoint),
      p_subscription_encrypted: "encrypted-blob",
    });
    expect(mockSeal).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "push-subscription", channel: "web" }),
      JSON.stringify(validSubscription),
    );
    // Ownership is resolved in one statement: no client-side read or delete
    // can interleave with a competing registration.
    expect(adminMock.findCalls("push_subscriptions", "select")).toHaveLength(0);
    expect(adminMock.findCalls("push_subscriptions", "delete")).toHaveLength(0);
  });

  it("claims an FCM token under its own channel", async () => {
    serverMock.setUser({ id: "u1" });
    adminMock.onRpc("claim_push_subscription", { data: { transferred: true } });

    const res = await POST(makeRequest({ channel: "fcm", token: "device-token" }));
    expect(res.status).toBe(200);

    const claims = adminMock.findCalls("rpc:claim_push_subscription", "rpc");
    expect(claims[0]?.args[1]).toMatchObject({
      p_user_id: "u1",
      p_channel: "fcm",
      p_endpoint_digest: hashEndpoint("device-token"),
    });
  });

  it("returns 400 for an FCM token with invalid characters without reaching the claim", async () => {
    serverMock.setUser({ id: "u1" });

    const res = await POST(
      makeRequest({ channel: "fcm", token: "tokento:espacos não permitidos" }),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Token FCM inválido");
    expect(adminMock.findCalls("rpc:claim_push_subscription", "rpc")).toHaveLength(0);
  });

  it("returns 400 for an FCM token above 4096 characters without reaching the claim", async () => {
    serverMock.setUser({ id: "u1" });

    const res = await POST(makeRequest({ channel: "fcm", token: "a".repeat(4097) }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Token FCM inválido");
    expect(adminMock.findCalls("rpc:claim_push_subscription", "rpc")).toHaveLength(0);
  });

  it("returns 400 when the FCM token is missing", async () => {
    serverMock.setUser({ id: "u1" });

    const res = await POST(makeRequest({ channel: "fcm" }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Token FCM inválido");
    expect(adminMock.findCalls("rpc:claim_push_subscription", "rpc")).toHaveLength(0);
  });

  it("accepts a valid FCM token at the 4096-character boundary", async () => {
    serverMock.setUser({ id: "u1" });
    adminMock.onRpc("claim_push_subscription", { data: { transferred: false } });

    const token = `${"a".repeat(4095)}:`;
    const res = await POST(makeRequest({ channel: "fcm", token }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("spends the push.subscribe bucket for both channels before any claim", async () => {
    serverMock.setUser({ id: "u1" });
    adminMock.onRpc("claim_push_subscription", { data: { transferred: false } });

    await POST(makeRequest({ channel: "fcm", token: "device-token" }));
    await POST(makeRequest({ subscription: validSubscription }));

    expect(mockEnforceRateLimit).toHaveBeenCalledTimes(2);
    expect(mockEnforceRateLimit).toHaveBeenNthCalledWith(1, "push.subscribe", "u1");
    expect(mockEnforceRateLimit).toHaveBeenNthCalledWith(2, "push.subscribe", "u1");
  });

  it("returns 429 without claiming when the limiter is saturated", async () => {
    serverMock.setUser({ id: "u1" });
    mockEnforceRateLimit.mockRejectedValue(
      new AppError("RATE_LIMIT_EXCEEDED", "Muitas requisições. Tente novamente em alguns segundos.", {
        statusCode: 429,
      }),
    );

    const res = await POST(makeRequest({ channel: "fcm", token: "device-token" }));

    expect(res.status).toBe(429);
    expect((await res.json()).error).toBe("Muitas requisições. Tente novamente em alguns segundos.");
    expect(adminMock.findCalls("rpc:claim_push_subscription", "rpc")).toHaveLength(0);
  });

  it("returns the safe 503 body without claiming when the limiter is unavailable", async () => {
    serverMock.setUser({ id: "u1" });
    mockEnforceRateLimit.mockRejectedValue(
      new AppError("RATE_LIMIT_UNAVAILABLE", "Não foi possível verificar o limite de requisições."),
    );

    const res = await POST(makeRequest({ subscription: validSubscription }));

    const body = await res.json();
    expect(res.status).toBe(503);
    expect(body.error).toBe("Serviço temporariamente indisponível");
    expect(JSON.stringify(body)).not.toContain("verificar o limite");
    expect(adminMock.findCalls("rpc:claim_push_subscription", "rpc")).toHaveLength(0);
  });

  it("returns 500 when the claim fails", async () => {
    serverMock.setUser({ id: "u1" });
    adminMock.onRpc("claim_push_subscription", { error: { message: "db error" } });

    const res = await POST(makeRequest({ subscription: validSubscription }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toContain("salvar");
  });

  const subscribeRequests = [
    { channel: "web", body: { subscription: validSubscription } },
    { channel: "fcm", body: { channel: "fcm", token: "device-token" } },
  ];

  it.each(subscribeRequests)(
    "answers 503 without claiming when the server keyset is unavailable on $channel",
    async ({ body }) => {
      serverMock.setUser({ id: "u1" });
      mockSeal.mockImplementationOnce(() => {
        throw new ServerSecretError(
          "server_secret_key_unavailable",
          "SERVER_SECRET_KEYS is not set",
        );
      });

      const res = await POST(makeRequest(body));

      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "Serviço temporariamente indisponível" });
      expect(adminMock.findCalls("rpc:claim_push_subscription", "rpc")).toHaveLength(0);
    },
  );

  it.each(subscribeRequests)(
    "rethrows other sealing failures on $channel instead of answering 503",
    async ({ body }) => {
      serverMock.setUser({ id: "u1" });
      mockSeal.mockImplementationOnce(() => {
        throw new Error("boom");
      });

      await expect(POST(makeRequest(body))).rejects.toThrow("boom");
      expect(adminMock.findCalls("rpc:claim_push_subscription", "rpc")).toHaveLength(0);
    },
  );
});
