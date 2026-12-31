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

const mockParseVoiceExpense = vi.fn();
vi.mock("@/expenses/server/parse-spoken-expense", () => ({
  parseVoiceExpense: (...args: unknown[]) => mockParseVoiceExpense(...args),
}));

const mockEnforceRateLimit = vi.fn();
const mockEnforceAiBudget = vi.fn();
vi.mock("@/shared/backend/rate-limit", () => ({
  enforceRateLimit: (...args: unknown[]) => mockEnforceRateLimit(...args),
  enforceAiBudget: (...args: unknown[]) => mockEnforceAiBudget(...args),
}));

const { POST } = await import("./route");

const ROUTE_URL = "http://localhost/api/voice/parse";

function jsonRequest(body: Record<string, unknown>) {
  return jsonPost(ROUTE_URL, body);
}

describe("POST /api/voice/parse", () => {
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
    parser: mockParseVoiceExpense,
    rateLimit: mockEnforceRateLimit,
    aiBudget: mockEnforceAiBudget,
    parsed: { title: "Test", totalCents: 100 },
  });

  // --- GEMINI_API_KEY ---

  it("returns 503 when GEMINI_API_KEY is not set", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");

    const res = await POST(jsonRequest({ text: "pizza 50 reais" }));

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.error).toBe("Reconhecimento de voz nao configurado");
    expect(mockEnforceRateLimit).not.toHaveBeenCalled();
    expect(mockParseVoiceExpense).not.toHaveBeenCalled();
  });

  // --- Rate limiting ---

  it("calls enforceRateLimit with the voice.parse bucket and the authenticated user id", async () => {
    mockParseVoiceExpense.mockResolvedValue({ title: "Test" });

    await POST(jsonRequest({ text: "pizza" }));

    expect(mockEnforceRateLimit).toHaveBeenCalledExactlyOnceWith("voice.parse", "user-123");
  });

  it("passes a distinct subject per authenticated user id", async () => {
    mockParseVoiceExpense.mockResolvedValue({ title: "Test" });
    mockGetUser.mockResolvedValue({ data: { user: { id: "user-A" } } });
    await POST(jsonRequest({ text: "pizza" }));
    expect(mockEnforceRateLimit).toHaveBeenLastCalledWith("voice.parse", "user-A");

    mockGetUser.mockResolvedValue({ data: { user: { id: "user-B" } } });
    await POST(jsonRequest({ text: "pizza" }));
    expect(mockEnforceRateLimit).toHaveBeenLastCalledWith("voice.parse", "user-B");
  });

  // --- Success ---

  it("returns 200 with parsed result on success", async () => {
    const parseResult = {
      title: "Pizza",
      totalCents: 5000,
      participants: ["João"],
    };
    mockParseVoiceExpense.mockResolvedValue(parseResult);

    const res = await POST(jsonRequest({ text: "pizza 50 reais" }));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual(parseResult);
  });

  it("passes trimmed text and members to parseVoiceExpense", async () => {
    mockParseVoiceExpense.mockResolvedValue({ title: "Test" });
    const members = [{ handle: "joao", name: "João" }];

    await POST(jsonRequest({ text: "  pizza 50  ", members }));

    expect(mockParseVoiceExpense).toHaveBeenCalledWith("pizza 50", "test-key", members);
  });

  // --- Error handling ---

  it("returns 500 when parseVoiceExpense throws a generic error", async () => {
    mockParseVoiceExpense.mockRejectedValue(new Error("Gemini API error"));

    const res = await POST(jsonRequest({ text: "pizza" }));

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.code).toBe("LLM_INTERNAL");
    expect(body.retryable).toBe(false);
    expect(body.timeout).toBe(false);
  });

  // --- Daily AI budget ---

  it("spends the daily AI budget with the authenticated user id alongside the per-minute limit", async () => {
    mockParseVoiceExpense.mockResolvedValue({ title: "Test" });

    await POST(jsonRequest({ text: "pizza" }));

    expect(mockEnforceAiBudget).toHaveBeenCalledExactlyOnceWith("user-123");
    expect(mockEnforceRateLimit).toHaveBeenCalledExactlyOnceWith("voice.parse", "user-123");
  });
});
