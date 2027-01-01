import { describe, it, expect, vi, beforeEach } from "vitest";
import { jsonPost } from "@/test/json-post";
import { itParsesExpenseTextRequests } from "@/test/parse-route-contract";

const mockGetUser = vi.fn();
vi.mock("@/shared/backend/supabase-server", () => ({
  createClient: vi.fn().mockResolvedValue({
    auth: {
      getUser: () => mockGetUser(),
      getClaims: async () => {
        const u = await mockGetUser();
        return u?.data?.user ? { data: { claims: { sub: u.data.user.id } }, error: null } : { data: null, error: null };
      },
    },
  }),
}));

const mockParseChatExpense = vi.fn();
vi.mock("@/expenses/server/parse-typed-expense", () => ({
  parseChatExpense: (...args: unknown[]) => mockParseChatExpense(...args),
}));

const mockEnforceRateLimit = vi.fn();
const mockEnforceAiBudget = vi.fn();
vi.mock("@/shared/backend/rate-limit", () => ({
  enforceRateLimit: (...args: unknown[]) => mockEnforceRateLimit(...args),
  enforceAiBudget: (...args: unknown[]) => mockEnforceAiBudget(...args),
}));

const { POST } = await import("./route");

const ROUTE_URL = "http://localhost/api/chat/parse";

function jsonRequest(body: Record<string, unknown>) {
  return jsonPost(ROUTE_URL, body);
}

describe("POST /api/chat/parse", () => {
  const authenticatedUser = { data: { user: { id: "user-123" } } };

  beforeEach(() => {
    mockGetUser.mockResolvedValue(authenticatedUser);
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    // vi.clearAllMocks() clears call history but not a queued rejection
    // implementation from a prior test — reset the default to success here.
    mockEnforceRateLimit.mockReset();
    mockEnforceRateLimit.mockResolvedValue(undefined);
    mockEnforceAiBudget.mockReset();
    mockEnforceAiBudget.mockResolvedValue(undefined);
  });

  itParsesExpenseTextRequests({
    url: ROUTE_URL,
    post: POST,
    getUser: mockGetUser,
    parser: mockParseChatExpense,
    rateLimit: mockEnforceRateLimit,
    aiBudget: mockEnforceAiBudget,
    parsed: { title: "Test", amountCents: 100, confidence: "high" },
  });

  // --- GEMINI_API_KEY ---

  it("returns 503 when GEMINI_API_KEY is not set", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");

    const res = await POST(jsonRequest({ text: "pizza 50 reais" }));

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toBe("Chat parser nao configurado");
    expect(mockEnforceRateLimit).not.toHaveBeenCalled();
    expect(mockParseChatExpense).not.toHaveBeenCalled();
  });

  // --- Rate limiting ---

  it("calls enforceRateLimit with the chat.parse bucket and the authenticated user id", async () => {
    mockParseChatExpense.mockResolvedValue({ title: "Test" });

    await POST(jsonRequest({ text: "pizza" }));

    expect(mockEnforceRateLimit).toHaveBeenCalledExactlyOnceWith("chat.parse", "user-123");
  });

  it("passes a distinct subject per authenticated user id", async () => {
    mockParseChatExpense.mockResolvedValue({ title: "Test" });
    mockGetUser.mockResolvedValue({ data: { user: { id: "user-A" } } });
    await POST(jsonRequest({ text: "pizza" }));
    expect(mockEnforceRateLimit).toHaveBeenLastCalledWith("chat.parse", "user-A");

    mockGetUser.mockResolvedValue({ data: { user: { id: "user-B" } } });
    await POST(jsonRequest({ text: "pizza" }));
    expect(mockEnforceRateLimit).toHaveBeenLastCalledWith("chat.parse", "user-B");
  });

  // --- Success ---

  it("returns 200 with parsed result on success", async () => {
    const parseResult = {
      title: "Pizza",
      amountCents: 5000,
      expenseType: "single_amount",
      splitType: "equal",
      items: [],
      participants: [{ spokenName: "João", matchedHandle: "joao", confidence: "high" }],
      payerHandle: "SELF",
      merchantName: null,
      confidence: "high",
    };
    mockParseChatExpense.mockResolvedValue(parseResult);

    const res = await POST(jsonRequest({ text: "pizza 50 reais" }));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual(parseResult);
  });

  it("passes trimmed text and members to parseChatExpense", async () => {
    mockParseChatExpense.mockResolvedValue({ title: "Test" });
    const members = [{ handle: "joao", name: "João" }];

    await POST(jsonRequest({ text: "  pizza 50  ", members }));

    expect(mockParseChatExpense).toHaveBeenCalledWith("pizza 50", "test-key", members);
  });

  // --- Error handling ---

  it.each([
    [429, 429, "LLM_QUOTA", true],
    [503, 503, "LLM_UNAVAILABLE", true],
    [401, 503, "LLM_CONFIG", false],
  ])("translates upstream %i into %i/%s", async (upstream, status, code, retryable) => {
    mockParseChatExpense.mockRejectedValue(Object.assign(new Error("leaked internal detail"), { status: upstream }));

    const res = await POST(jsonRequest({ text: "pizza" }));

    expect(res.status).toBe(status);
    const body = await res.json();
    expect(body.code).toBe(code);
    expect(body.retryable).toBe(retryable);
    // Provider text must never reach the client.
    expect(JSON.stringify(body)).not.toContain("leaked internal detail");
  });

  it("returns a non-retryable internal failure for an unknown error", async () => {
    mockParseChatExpense.mockRejectedValue(new Error("leaked internal detail"));

    const res = await POST(jsonRequest({ text: "pizza" }));

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.code).toBe("LLM_INTERNAL");
    expect(body.retryable).toBe(false);
    expect(body.timeout).toBe(false);
    expect(JSON.stringify(body)).not.toContain("leaked internal detail");
  });

  // --- Daily AI budget ---

  it("spends the daily AI budget with the authenticated user id alongside the per-minute limit", async () => {
    mockParseChatExpense.mockResolvedValue({ title: "Test" });

    await POST(jsonRequest({ text: "pizza" }));

    expect(mockEnforceAiBudget).toHaveBeenCalledExactlyOnceWith("user-123");
    expect(mockEnforceRateLimit).toHaveBeenCalledExactlyOnceWith("chat.parse", "user-123");
  });
});
