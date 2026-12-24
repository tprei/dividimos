import { describe, it, expect, vi, beforeEach } from "vitest";
import { POST } from "./route";
import { AppError } from "@/shared/backend/api-error";

const mocks = vi.hoisted(() => ({
  getClaims: vi.fn(),
  suggestSplitModes: vi.fn(),
  enforceRateLimit: vi.fn(),
  enforceAiBudget: vi.fn(),
}));

vi.mock("@/shared/backend/supabase-server", () => ({
  createClient: vi.fn().mockResolvedValue({
    auth: { getClaims: mocks.getClaims },
  }),
}));

vi.mock("@/expenses/server/suggest-claim-modes", () => ({
  suggestSplitModes: mocks.suggestSplitModes,
}));

vi.mock("@/shared/backend/rate-limit", () => ({
  enforceRateLimit: mocks.enforceRateLimit,
  enforceAiBudget: mocks.enforceAiBudget,
}));

const RATE_LIMIT_MESSAGE = "Muitas requisições. Tente novamente em alguns segundos.";
const DAILY_BUDGET_MESSAGE = "Limite diário de leituras com IA atingido. Tente amanhã.";
const ACCOUNT_DELETED_MESSAGE = "Esta conta foi excluída.";

const VALID_ITEMS = [
  { description: "Cerveja", quantityMilliunits: 2000, icon: "beer" },
  { description: "Porção de fritas", quantityMilliunits: 1000, icon: null },
];

function jsonRequest(body: unknown): Request {
  return new Request("http://localhost/api/receipt/split-modes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/receipt/split-modes", () => {
  beforeEach(() => {
    mocks.getClaims.mockReset();
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: "user-123" } }, error: null });
    mocks.enforceRateLimit.mockReset();
    mocks.enforceRateLimit.mockResolvedValue(undefined);
    mocks.enforceAiBudget.mockReset();
    mocks.enforceAiBudget.mockResolvedValue(undefined);
    mocks.suggestSplitModes.mockReset();
    mocks.suggestSplitModes.mockResolvedValue(["per_unit", "shared"]);
    vi.stubEnv("GEMINI_API_KEY", "test-key");
  });

  it("returns 401 when there is no session", async () => {
    mocks.getClaims.mockResolvedValue({ data: null, error: null });

    const res = await POST(jsonRequest({ items: VALID_ITEMS }));

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "Não autenticado" });
    expect(mocks.suggestSplitModes).not.toHaveBeenCalled();
  });

  it("returns 503 when GEMINI_API_KEY is not set", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");

    const res = await POST(jsonRequest({ items: VALID_ITEMS }));

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Sugestão de divisão não configurada" });
    expect(mocks.suggestSplitModes).not.toHaveBeenCalled();
  });

  it("returns 429 when the per-minute limit is exceeded", async () => {
    mocks.enforceRateLimit.mockRejectedValue(
      new AppError("RATE_LIMIT_EXCEEDED", RATE_LIMIT_MESSAGE, { statusCode: 429 }),
    );

    const res = await POST(jsonRequest({ items: VALID_ITEMS }));

    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: RATE_LIMIT_MESSAGE });
    expect(mocks.suggestSplitModes).not.toHaveBeenCalled();
  });

  it("returns 429 when the daily AI budget is spent", async () => {
    mocks.enforceAiBudget.mockRejectedValue(
      new AppError("RATE_LIMIT_EXCEEDED", DAILY_BUDGET_MESSAGE, { statusCode: 429 }),
    );

    const res = await POST(jsonRequest({ items: VALID_ITEMS }));

    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: DAILY_BUDGET_MESSAGE });
    expect(mocks.suggestSplitModes).not.toHaveBeenCalled();
  });

  it("returns 403 when the account has been deleted", async () => {
    mocks.enforceRateLimit.mockRejectedValue(new AppError("ACCOUNT_DELETED", ACCOUNT_DELETED_MESSAGE));

    const res = await POST(jsonRequest({ items: VALID_ITEMS }));

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: ACCOUNT_DELETED_MESSAGE });
    expect(mocks.suggestSplitModes).not.toHaveBeenCalled();
  });

  it("returns 503 when the rate limiter is unavailable", async () => {
    mocks.enforceRateLimit.mockRejectedValue(
      new AppError("RATE_LIMIT_UNAVAILABLE", "Não foi possível verificar o limite de requisições."),
    );

    const res = await POST(jsonRequest({ items: VALID_ITEMS }));

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "Serviço temporariamente indisponível" });
    expect(mocks.suggestSplitModes).not.toHaveBeenCalled();
  });

  it.each([
    ["an empty item list", { items: [] }],
    ["more than 100 items", { items: Array.from({ length: 101 }, () => VALID_ITEMS[0]) }],
    [
      "an icon outside the known set",
      { items: [{ description: "Cerveja", quantityMilliunits: 1000, icon: "not-an-icon" }] },
    ],
    [
      "a fractional quantity",
      { items: [{ description: "Cerveja", quantityMilliunits: 1.5, icon: null }] },
    ],
    [
      "a blank description",
      { items: [{ description: "   ", quantityMilliunits: 1000, icon: null }] },
    ],
  ])("returns 400 without calling the model for %s", async (_label, body) => {
    const res = await POST(jsonRequest(body));

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Itens inválidos" });
    expect(mocks.suggestSplitModes).not.toHaveBeenCalled();
  });

  it("returns 400 when the body is not JSON", async () => {
    const res = await POST(
      new Request("http://localhost/api/receipt/split-modes", { method: "POST", body: "{" }),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Corpo da requisicao invalido" });
    expect(mocks.suggestSplitModes).not.toHaveBeenCalled();
  });

  it("returns the modes for the validated items", async () => {
    const res = await POST(jsonRequest({ items: VALID_ITEMS }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ modes: ["per_unit", "shared"] });
    expect(mocks.suggestSplitModes).toHaveBeenCalledWith(VALID_ITEMS, "test-key");
  });

  it("returns 504 with the timeout flag when the model times out", async () => {
    const timeoutError = new Error("deadline");
    timeoutError.name = "TimeoutError";
    mocks.suggestSplitModes.mockRejectedValue(timeoutError);

    const res = await POST(jsonRequest({ items: VALID_ITEMS }));

    expect(res.status).toBe(504);
    expect(await res.json()).toEqual({
      error: "Demorou demais. Tente de novo.",
      code: "LLM_TIMEOUT",
      retryable: true,
      timeout: true,
    });
  });

  it("returns 429 with the quota copy when the model is rate limited", async () => {
    mocks.suggestSplitModes.mockRejectedValue(Object.assign(new Error("quota"), { status: 429 }));

    const res = await POST(jsonRequest({ items: VALID_ITEMS }));

    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({
      error: "Muitas requisições agora. Tente de novo em alguns segundos.",
      code: "LLM_QUOTA",
      retryable: true,
      timeout: false,
    });
  });

  it("returns 500 without leaking the model error text", async () => {
    mocks.suggestSplitModes.mockRejectedValue(new Error("upstream detail"));

    const res = await POST(jsonRequest({ items: VALID_ITEMS }));

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({
      error: "Não foi possível processar agora.",
      code: "LLM_INTERNAL",
      retryable: false,
      timeout: false,
    });
  });
});
