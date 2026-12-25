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

vi.mock("@/shared/backend/server-secrets", () => ({
  hashEndpoint: (val: string) => `\\x${val}`,
}));

import { POST } from "./route";

function makeRequest(body: unknown): Request {
  return new Request("http://localhost/api/push/status", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/push/status", () => {
  beforeEach(() => {
    serverMock.reset();
    adminMock.reset();
  });

  it("requires a session", async () => {
    const res = await POST(makeRequest({ endpoint: "https://push.example.com/a" }));
    expect(res.status).toBe(401);
  });

  it("reports subscribed when this account owns the endpoint", async () => {
    serverMock.setUser({ id: "u1" });
    adminMock.onTable("push_subscriptions", { data: { user_id: "u1" } });

    const res = await POST(makeRequest({ endpoint: "https://push.example.com/a" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ subscribed: true });
  });

  it("reports not subscribed when another account owns the endpoint", async () => {
    serverMock.setUser({ id: "u1" });
    adminMock.onTable("push_subscriptions", { data: { user_id: "u2" } });

    const res = await POST(makeRequest({ endpoint: "https://push.example.com/a" }));
    expect(await res.json()).toEqual({ subscribed: false });
  });

  it("reports not subscribed when no row exists", async () => {
    serverMock.setUser({ id: "u1" });
    adminMock.onTable("push_subscriptions", { data: null });

    const res = await POST(makeRequest({ endpoint: "https://push.example.com/a" }));
    expect(await res.json()).toEqual({ subscribed: false });
  });

  it("rejects a request without an endpoint", async () => {
    serverMock.setUser({ id: "u1" });
    const res = await POST(makeRequest({}));
    expect(res.status).toBe(400);
  });
});
