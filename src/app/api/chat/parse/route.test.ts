import { describe, it, expect, vi, beforeEach } from "vitest";

const mockGetUser = vi.fn();
vi.mock("@/shared/backend/supabase-server", () => ({
  createClient: vi.fn().mockResolvedValue({
    auth: {
      getUser: () => mockGetUser(),
      getClaims: async () => {
        const u = await mockGetUser();
        return u?.data?.user
          ? { data: { claims: { sub: u.data.user.id } }, error: null }
          : { data: null, error: null };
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
const { AppError } = await import("@/shared/backend/api-error");

const DAILY_BUDGET_MESSAGE =
  "Você usou o limite diário de leituras com IA. Tente de novo amanhã.";
const ACCOUNT_DELETED_MESSAGE =
  "Sua conta foi excluída e não pode mais usar o Dividimos.";

function jsonRequest(body: Record<string, unknown>) {
  return new Request("http://localhost/api/chat/parse", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function textRequest(text: string) {
  return new Request("http://localhost/api/chat/parse", {
    method: "POST",
    body: text,
  });
}

describe("POST /api/chat/parse", () => {
  const authenticatedUser = { data: { user: { id: "user-123" } } };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue(authenticatedUser);
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    // vi.clearAllMocks() clears call history but not a queued rejection
    // implementation from a prior test — reset the default to success here.
    mockEnforceRateLimit.mockReset();
    mockEnforceRateLimit.mockResolvedValue(undefined);
    mockEnforceAiBudget.mockReset();
    mockEnforceAiBudget.mockResolvedValue(undefined);
  });

  // --- Auth ---

  it("returns 401 when not authenticated", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });

    const res = await POST(jsonRequest({ text: "pizza 50 reais" }));

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe("Não autenticado");
    expect(mockEnforceRateLimit).not.toHaveBeenCalled();
    expect(mockParseChatExpense).not.toHaveBeenCalled();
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

  it("returns 503 when GEMINI_API_KEY is whitespace only", async () => {
    vi.stubEnv("GEMINI_API_KEY", "   ");

    const res = await POST(jsonRequest({ text: "pizza 50 reais" }));

    expect(res.status).toBe(503);
    expect(mockEnforceRateLimit).not.toHaveBeenCalled();
    expect(mockParseChatExpense).not.toHaveBeenCalled();
  });

  it("trims a padded GEMINI_API_KEY before passing it to the parser", async () => {
    vi.stubEnv("GEMINI_API_KEY", "  test-key  ");
    mockParseChatExpense.mockResolvedValue({ title: "Test" });

    await POST(jsonRequest({ text: "pizza" }));

    expect(mockParseChatExpense).toHaveBeenCalledWith("pizza", "test-key", undefined);
  });

  // --- Body parsing ---

  it("returns 400 when body is not valid JSON", async () => {
    const res = await POST(textRequest("not json"));

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Corpo da requisicao invalido");
    expect(mockParseChatExpense).not.toHaveBeenCalled();
  });

  // --- Text validation ---

  it("returns 400 when text field is missing", async () => {
    const res = await POST(jsonRequest({}));

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Campo 'text' obrigatorio");
    expect(mockParseChatExpense).not.toHaveBeenCalled();
  });

  it("returns 400 when text is empty string", async () => {
    const res = await POST(jsonRequest({ text: "" }));

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Campo 'text' obrigatorio");
  });

  it("returns 400 when text is whitespace only", async () => {
    const res = await POST(jsonRequest({ text: "   " }));

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Campo 'text' obrigatorio");
  });

  it("returns 400 when text is not a string", async () => {
    const res = await POST(jsonRequest({ text: 123 }));

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Campo 'text' obrigatorio");
  });

  it("returns 413 when text exceeds 2000 characters", async () => {
    const res = await POST(jsonRequest({ text: "a".repeat(2001) }));

    expect(res.status).toBe(413);
    const body = await res.json();
    expect(body.error).toContain("2000");
    expect(mockParseChatExpense).not.toHaveBeenCalled();
  });

  it("accepts text at exactly 2000 characters", async () => {
    mockParseChatExpense.mockResolvedValue({
      title: "Test",
      amountCents: 100,
      confidence: "high",
    });

    const res = await POST(jsonRequest({ text: "a".repeat(2000) }));

    expect(res.status).toBe(200);
  });

  // --- Members validation ---

  it("returns 400 when members is not an array", async () => {
    const res = await POST(
      jsonRequest({ text: "pizza", members: "not-array" }),
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Campo 'members' deve ser um array");
    expect(mockParseChatExpense).not.toHaveBeenCalled();
  });

  it("returns 400 when members exceeds 100 items", async () => {
    const members = Array.from({ length: 101 }, (_, i) => ({
      handle: `user${i}`,
      name: `User ${i}`,
    }));

    const res = await POST(jsonRequest({ text: "pizza", members }));

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("limite");
    expect(mockParseChatExpense).not.toHaveBeenCalled();
  });

  it("accepts members at exactly 100 items", async () => {
    mockParseChatExpense.mockResolvedValue({
      title: "Test",
      amountCents: 100,
      confidence: "high",
    });
    const members = Array.from({ length: 100 }, (_, i) => ({
      handle: `user${i}`,
      name: `User ${i}`,
    }));

    const res = await POST(jsonRequest({ text: "pizza", members }));

    expect(res.status).toBe(200);
  });

  it("returns 400 when member handle is not a string", async () => {
    const res = await POST(
      jsonRequest({
        text: "pizza",
        members: [{ handle: 123, name: "Test" }],
      }),
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Cada membro deve ter 'handle' e 'name'");
    expect(mockParseChatExpense).not.toHaveBeenCalled();
  });

  it("returns 400 when member name is not a string", async () => {
    const res = await POST(
      jsonRequest({
        text: "pizza",
        members: [{ handle: "test", name: null }],
      }),
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Cada membro deve ter 'handle' e 'name'");
  });

  it("returns 400 (not a TypeError) when a members entry is null", async () => {
    const res = await POST(
      jsonRequest({ text: "pizza", members: [null] }),
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Cada membro deve ter 'handle' e 'name'");
    expect(mockParseChatExpense).not.toHaveBeenCalled();
  });

  it("returns 400 when a members entry is a primitive", async () => {
    const res = await POST(
      jsonRequest({ text: "pizza", members: ["not-an-object"] }),
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Cada membro deve ter 'handle' e 'name'");
  });

  it("returns 400 when member handle exceeds 50 chars", async () => {
    const res = await POST(
      jsonRequest({
        text: "pizza",
        members: [{ handle: "a".repeat(51), name: "Test" }],
      }),
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("tamanho");
  });

  it("returns 400 when member name exceeds 100 chars", async () => {
    const res = await POST(
      jsonRequest({
        text: "pizza",
        members: [{ handle: "test", name: "a".repeat(101) }],
      }),
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("tamanho");
  });

  it("accepts member with handle at 50 chars and name at 100 chars", async () => {
    mockParseChatExpense.mockResolvedValue({
      title: "Test",
      amountCents: 100,
      confidence: "high",
    });

    const res = await POST(
      jsonRequest({
        text: "pizza",
        members: [{ handle: "a".repeat(50), name: "b".repeat(100) }],
      }),
    );

    expect(res.status).toBe(200);
  });

  // --- Rate limiting ---

  it("calls enforceRateLimit with the chat.parse bucket and the authenticated user id", async () => {
    mockParseChatExpense.mockResolvedValue({ title: "Test" });

    await POST(jsonRequest({ text: "pizza" }));

    expect(mockEnforceRateLimit).toHaveBeenCalledExactlyOnceWith("chat.parse", "user-123");
  });

  it("resolves the limiter before starting the parser call", async () => {
    const order: string[] = [];
    mockEnforceRateLimit.mockImplementation(async () => {
      order.push("limiter");
    });
    mockParseChatExpense.mockImplementation(async () => {
      order.push("parser");
      return { title: "Test" };
    });

    await POST(jsonRequest({ text: "pizza" }));

    expect(order).toEqual(["limiter", "parser"]);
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

  it("returns 429 and invokes the parser zero times when the limiter is saturated on the first call", async () => {
    mockEnforceRateLimit.mockRejectedValue(
      new AppError("RATE_LIMIT_EXCEEDED", "Muitas requisições. Tente novamente em alguns segundos.", {
        statusCode: 429,
      }),
    );

    const res = await POST(jsonRequest({ text: "pizza" }));

    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body).toEqual({ error: "Muitas requisições. Tente novamente em alguns segundos." });
    expect(mockParseChatExpense).not.toHaveBeenCalled();
  });

  it("simulates 30 admitted requests followed by a 31st rejection with parser count pinned at 30", async () => {
    mockParseChatExpense.mockResolvedValue({ title: "Test" });
    let call = 0;
    mockEnforceRateLimit.mockImplementation(async () => {
      call += 1;
      if (call > 30) {
        throw new AppError("RATE_LIMIT_EXCEEDED", "Muitas requisições. Tente novamente em alguns segundos.", {
          statusCode: 429,
        });
      }
    });

    for (let i = 0; i < 30; i++) {
      const res = await POST(jsonRequest({ text: "pizza" }));
      expect(res.status).toBe(200);
    }
    expect(mockParseChatExpense).toHaveBeenCalledTimes(30);

    const rejected = await POST(jsonRequest({ text: "pizza" }));
    expect(rejected.status).toBe(429);
    expect(mockParseChatExpense).toHaveBeenCalledTimes(30);
  });

  it("returns the exact safe 503 body and invokes the parser zero times when the limiter is unavailable", async () => {
    mockEnforceRateLimit.mockRejectedValue(
      new AppError("RATE_LIMIT_UNAVAILABLE", "Não foi possível verificar o limite de requisições."),
    );

    const res = await POST(jsonRequest({ text: "pizza" }));

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toEqual({ error: "Serviço temporariamente indisponível" });
    expect(JSON.stringify(body)).not.toContain("verificar o limite");
    expect(mockParseChatExpense).not.toHaveBeenCalled();
  });

  it("returns the exact safe 503 body and invokes the parser zero times on an unknown limiter throw", async () => {
    mockEnforceRateLimit.mockRejectedValue(new Error("unexpected"));

    const res = await POST(jsonRequest({ text: "pizza" }));

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toEqual({ error: "Serviço temporariamente indisponível" });
    expect(mockParseChatExpense).not.toHaveBeenCalled();
  });

  it("shows exactly one limiter call after an admitted token even when the parser throws", async () => {
    mockParseChatExpense.mockRejectedValue(new Error("Gemini API error"));

    const res = await POST(jsonRequest({ text: "pizza" }));

    expect(res.status).toBe(500);
    expect(mockEnforceRateLimit).toHaveBeenCalledOnce();
    expect(mockParseChatExpense).toHaveBeenCalledOnce();
  });

  it("shows exactly one limiter call after an admitted token even when the parser times out", async () => {
    const err = new Error("timed out");
    err.name = "TimeoutError";
    mockParseChatExpense.mockRejectedValue(err);

    const res = await POST(jsonRequest({ text: "pizza" }));

    expect(res.status).toBe(504);
    expect(mockEnforceRateLimit).toHaveBeenCalledOnce();
    expect(mockParseChatExpense).toHaveBeenCalledOnce();
  });

  // --- Success ---

  it("returns 200 with parsed result on success", async () => {
    const parseResult = {
      title: "Pizza",
      amountCents: 5000,
      expenseType: "single_amount",
      splitType: "equal",
      items: [],
      participants: [
        { spokenName: "João", matchedHandle: "joao", confidence: "high" },
      ],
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

    expect(mockParseChatExpense).toHaveBeenCalledWith(
      "pizza 50",
      "test-key",
      members,
    );
  });

  it("passes undefined members when not provided", async () => {
    mockParseChatExpense.mockResolvedValue({ title: "Test" });

    await POST(jsonRequest({ text: "pizza" }));

    expect(mockParseChatExpense).toHaveBeenCalledWith(
      "pizza",
      "test-key",
      undefined,
    );
  });

  // --- Error handling ---

  it.each([
    [429, 429, "LLM_QUOTA", true],
    [503, 503, "LLM_UNAVAILABLE", true],
    [401, 503, "LLM_CONFIG", false],
  ])(
    "translates upstream %i into %i/%s",
    async (upstream, status, code, retryable) => {
      mockParseChatExpense.mockRejectedValue(
        Object.assign(new Error("leaked internal detail"), { status: upstream }),
      );

      const res = await POST(jsonRequest({ text: "pizza" }));

      expect(res.status).toBe(status);
      const body = await res.json();
      expect(body.code).toBe(code);
      expect(body.retryable).toBe(retryable);
      // Provider text must never reach the client.
      expect(JSON.stringify(body)).not.toContain("leaked internal detail");
    },
  );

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

  it("returns 504 with timeout flag on TimeoutError", async () => {
    const err = new Error("timed out");
    err.name = "TimeoutError";
    mockParseChatExpense.mockRejectedValue(err);

    const res = await POST(jsonRequest({ text: "pizza" }));

    expect(res.status).toBe(504);
    const body = await res.json();
    expect(body.timeout).toBe(true);
    expect(body.code).toBe("LLM_TIMEOUT");
    expect(body.retryable).toBe(true);
  });

  it("returns 504 with timeout flag on AbortError", async () => {
    const err = new Error("aborted");
    err.name = "AbortError";
    mockParseChatExpense.mockRejectedValue(err);

    const res = await POST(jsonRequest({ text: "pizza" }));

    expect(res.status).toBe(504);
    const body = await res.json();
    expect(body.timeout).toBe(true);
  });

  // --- Daily AI budget ---

  it("spends the daily AI budget with the authenticated user id alongside the per-minute limit", async () => {
    mockParseChatExpense.mockResolvedValue({ title: "Test" });

    await POST(jsonRequest({ text: "pizza" }));

    expect(mockEnforceAiBudget).toHaveBeenCalledExactlyOnceWith("user-123");
    expect(mockEnforceRateLimit).toHaveBeenCalledExactlyOnceWith("chat.parse", "user-123");
  });

  it("spends both limiters before reading the request body", async () => {
    const order: string[] = [];
    mockEnforceRateLimit.mockImplementation(async () => {
      order.push("per-minute");
    });
    mockEnforceAiBudget.mockImplementation(async () => {
      order.push("daily");
    });

    // The body never parses: a 400 here proves the limits ran first.
    const res = await POST(textRequest("not json"));

    expect(res.status).toBe(400);
    expect(order).toEqual(["per-minute", "daily"]);
  });

  it("returns 429 with the daily-budget copy when the daily AI budget is exhausted", async () => {
    mockEnforceAiBudget.mockRejectedValue(
      new AppError("RATE_LIMIT_EXCEEDED", DAILY_BUDGET_MESSAGE, { statusCode: 429 }),
    );

    const res = await POST(jsonRequest({ text: "pizza" }));

    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body).toEqual({ error: DAILY_BUDGET_MESSAGE });
    expect(mockParseChatExpense).not.toHaveBeenCalled();
  });

  it("returns 503 when the daily AI budget cannot be verified", async () => {
    mockEnforceAiBudget.mockRejectedValue(
      new AppError("RATE_LIMIT_UNAVAILABLE", "Não foi possível verificar o limite de requisições."),
    );

    const res = await POST(jsonRequest({ text: "pizza" }));

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toEqual({ error: "Serviço temporariamente indisponível" });
    expect(mockParseChatExpense).not.toHaveBeenCalled();
  });

  it("returns 403 and invokes the parser zero times when the account is deleted", async () => {
    mockEnforceAiBudget.mockRejectedValue(
      new AppError("ACCOUNT_DELETED", ACCOUNT_DELETED_MESSAGE),
    );

    const res = await POST(jsonRequest({ text: "pizza" }));

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body).toEqual({ error: ACCOUNT_DELETED_MESSAGE });
    expect(mockParseChatExpense).not.toHaveBeenCalled();
  });
});
