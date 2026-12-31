import { expect, it, vi, type Mock } from "vitest";
import { AppError } from "@/shared/backend/api-error";
import { jsonPost } from "@/test/json-post";

const DAILY_BUDGET_MESSAGE = "Você usou o limite diário de leituras com IA. Tente de novo amanhã.";
const ACCOUNT_DELETED_MESSAGE = "Sua conta foi excluída e não pode mais usar o Dividimos.";

export function itRefusesOverTheDailyBudget(route: { send: () => Promise<Response>; aiBudget: Mock; work: Mock }) {
  it("returns 429 with the daily-budget copy when the daily AI budget is exhausted", async () => {
    route.aiBudget.mockRejectedValue(new AppError("RATE_LIMIT_EXCEEDED", DAILY_BUDGET_MESSAGE, { statusCode: 429 }));

    const res = await route.send();

    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body).toEqual({ error: DAILY_BUDGET_MESSAGE });
    expect(route.work).not.toHaveBeenCalled();
  });

  it("returns 503 when the daily AI budget cannot be verified", async () => {
    route.aiBudget.mockRejectedValue(
      new AppError("RATE_LIMIT_UNAVAILABLE", "Não foi possível verificar o limite de requisições."),
    );

    const res = await route.send();

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toEqual({ error: "Serviço temporariamente indisponível" });
    expect(route.work).not.toHaveBeenCalled();
  });
}

export function itParsesExpenseTextRequests(route: {
  url: string;
  post: (request: Request) => Promise<Response>;
  getUser: Mock;
  parser: Mock;
  rateLimit: Mock;
  aiBudget: Mock;
  parsed: Record<string, unknown>;
}) {
  const send = (body: Record<string, unknown>) => route.post(jsonPost(route.url, body));

  it("returns 401 when not authenticated", async () => {
    route.getUser.mockResolvedValue({ data: { user: null } });

    const res = await send({ text: "pizza 50 reais" });

    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe("Não autenticado");
    expect(route.rateLimit).not.toHaveBeenCalled();
    expect(route.parser).not.toHaveBeenCalled();
  });

  it("returns 503 when GEMINI_API_KEY is whitespace only", async () => {
    vi.stubEnv("GEMINI_API_KEY", "   ");

    const res = await send({ text: "pizza 50 reais" });

    expect(res.status).toBe(503);
    expect(route.rateLimit).not.toHaveBeenCalled();
    expect(route.parser).not.toHaveBeenCalled();
  });

  it("trims a padded GEMINI_API_KEY before passing it to the parser", async () => {
    vi.stubEnv("GEMINI_API_KEY", "  test-key  ");
    route.parser.mockResolvedValue({ title: "Test" });

    await send({ text: "pizza" });

    expect(route.parser).toHaveBeenCalledWith("pizza", "test-key", undefined);
  });

  it("returns 400 when body is not valid JSON", async () => {
    const res = await route.post(new Request(route.url, { method: "POST", body: "not json" }));

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Corpo da requisicao invalido");
    expect(route.parser).not.toHaveBeenCalled();
  });

  it("returns 400 when text field is missing", async () => {
    const res = await send({});

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Campo 'text' obrigatorio");
    expect(route.parser).not.toHaveBeenCalled();
  });

  it("returns 400 when text is empty string", async () => {
    const res = await send({ text: "" });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Campo 'text' obrigatorio");
  });

  it("returns 400 when text is whitespace only", async () => {
    const res = await send({ text: "   " });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Campo 'text' obrigatorio");
  });

  it("returns 400 when text is not a string", async () => {
    const res = await send({ text: 123 });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Campo 'text' obrigatorio");
  });

  it("returns 413 when text exceeds 2000 characters", async () => {
    const res = await send({ text: "a".repeat(2001) });

    expect(res.status).toBe(413);
    const body = await res.json();
    expect(body.error).toContain("2000");
    expect(route.parser).not.toHaveBeenCalled();
  });

  it("accepts text at exactly 2000 characters", async () => {
    route.parser.mockResolvedValue(route.parsed);

    const res = await send({ text: "a".repeat(2000) });

    expect(res.status).toBe(200);
  });

  it("returns 400 when members is not an array", async () => {
    const res = await send({ text: "pizza", members: "not-array" });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Campo 'members' deve ser um array");
    expect(route.parser).not.toHaveBeenCalled();
  });

  it("returns 400 when members exceeds 100 items", async () => {
    const members = Array.from({ length: 101 }, (_, i) => ({
      handle: `user${i}`,
      name: `User ${i}`,
    }));

    const res = await send({ text: "pizza", members });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("limite");
    expect(route.parser).not.toHaveBeenCalled();
  });

  it("accepts members at exactly 100 items", async () => {
    route.parser.mockResolvedValue(route.parsed);
    const members = Array.from({ length: 100 }, (_, i) => ({
      handle: `user${i}`,
      name: `User ${i}`,
    }));

    const res = await send({ text: "pizza", members });

    expect(res.status).toBe(200);
  });

  it("returns 400 when member handle is not a string", async () => {
    const res = await send({ text: "pizza", members: [{ handle: 123, name: "Test" }] });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Cada membro deve ter 'handle' e 'name'");
    expect(route.parser).not.toHaveBeenCalled();
  });

  it("returns 400 when member name is not a string", async () => {
    const res = await send({ text: "pizza", members: [{ handle: "test", name: null }] });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Cada membro deve ter 'handle' e 'name'");
  });

  it("returns 400 (not a TypeError) when a members entry is null", async () => {
    const res = await send({ text: "pizza", members: [null] });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Cada membro deve ter 'handle' e 'name'");
    expect(route.parser).not.toHaveBeenCalled();
  });

  it("returns 400 when a members entry is a primitive", async () => {
    const res = await send({ text: "pizza", members: ["not-an-object"] });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Cada membro deve ter 'handle' e 'name'");
  });

  it("returns 400 when member handle exceeds 50 chars", async () => {
    const res = await send({ text: "pizza", members: [{ handle: "a".repeat(51), name: "Test" }] });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("tamanho");
  });

  it("returns 400 when member name exceeds 100 chars", async () => {
    const res = await send({ text: "pizza", members: [{ handle: "test", name: "a".repeat(101) }] });

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("tamanho");
  });

  it("accepts member with handle at 50 chars and name at 100 chars", async () => {
    route.parser.mockResolvedValue(route.parsed);

    const res = await send({
      text: "pizza",
      members: [{ handle: "a".repeat(50), name: "b".repeat(100) }],
    });

    expect(res.status).toBe(200);
  });

  it("resolves the limiter before starting the parser call", async () => {
    const order: string[] = [];
    route.rateLimit.mockImplementation(async () => {
      order.push("limiter");
    });
    route.parser.mockImplementation(async () => {
      order.push("parser");
      return { title: "Test" };
    });

    await send({ text: "pizza" });

    expect(order).toEqual(["limiter", "parser"]);
  });

  it("returns 429 and invokes the parser zero times when the limiter is saturated on the first call", async () => {
    route.rateLimit.mockRejectedValue(
      new AppError("RATE_LIMIT_EXCEEDED", "Muitas requisições. Tente novamente em alguns segundos.", {
        statusCode: 429,
      }),
    );

    const res = await send({ text: "pizza" });

    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body).toEqual({ error: "Muitas requisições. Tente novamente em alguns segundos." });
    expect(route.parser).not.toHaveBeenCalled();
  });

  it("simulates 30 admitted requests followed by a 31st rejection with parser count pinned at 30", async () => {
    route.parser.mockResolvedValue({ title: "Test" });
    let call = 0;
    route.rateLimit.mockImplementation(async () => {
      call += 1;
      if (call > 30) {
        throw new AppError("RATE_LIMIT_EXCEEDED", "Muitas requisições. Tente novamente em alguns segundos.", {
          statusCode: 429,
        });
      }
    });

    for (let i = 0; i < 30; i++) {
      const res = await send({ text: "pizza" });
      expect(res.status).toBe(200);
    }
    expect(route.parser).toHaveBeenCalledTimes(30);

    const rejected = await send({ text: "pizza" });
    expect(rejected.status).toBe(429);
    expect(route.parser).toHaveBeenCalledTimes(30);
  });

  it("returns the exact safe 503 body and invokes the parser zero times when the limiter is unavailable", async () => {
    route.rateLimit.mockRejectedValue(
      new AppError("RATE_LIMIT_UNAVAILABLE", "Não foi possível verificar o limite de requisições."),
    );

    const res = await send({ text: "pizza" });

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toEqual({ error: "Serviço temporariamente indisponível" });
    expect(JSON.stringify(body)).not.toContain("verificar o limite");
    expect(route.parser).not.toHaveBeenCalled();
  });

  it("returns the exact safe 503 body and invokes the parser zero times on an unknown limiter throw", async () => {
    route.rateLimit.mockRejectedValue(new Error("unexpected"));

    const res = await send({ text: "pizza" });

    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toEqual({ error: "Serviço temporariamente indisponível" });
    expect(route.parser).not.toHaveBeenCalled();
  });

  it("shows exactly one limiter call after an admitted token even when the parser throws", async () => {
    route.parser.mockRejectedValue(new Error("Gemini API error"));

    const res = await send({ text: "pizza" });

    expect(res.status).toBe(500);
    expect(route.rateLimit).toHaveBeenCalledOnce();
    expect(route.parser).toHaveBeenCalledOnce();
  });

  it("shows exactly one limiter call after an admitted token even when the parser times out", async () => {
    const err = new Error("timed out");
    err.name = "TimeoutError";
    route.parser.mockRejectedValue(err);

    const res = await send({ text: "pizza" });

    expect(res.status).toBe(504);
    expect(route.rateLimit).toHaveBeenCalledOnce();
    expect(route.parser).toHaveBeenCalledOnce();
  });

  it("passes undefined members when not provided", async () => {
    route.parser.mockResolvedValue({ title: "Test" });

    await send({ text: "pizza" });

    expect(route.parser).toHaveBeenCalledWith("pizza", "test-key", undefined);
  });

  it("returns 504 with timeout flag on TimeoutError", async () => {
    const err = new Error("timed out");
    err.name = "TimeoutError";
    route.parser.mockRejectedValue(err);

    const res = await send({ text: "pizza" });

    expect(res.status).toBe(504);
    const body = await res.json();
    expect(body.timeout).toBe(true);
    expect(body.code).toBe("LLM_TIMEOUT");
    expect(body.retryable).toBe(true);
  });

  it("returns 504 with timeout flag on AbortError", async () => {
    const err = new Error("aborted");
    err.name = "AbortError";
    route.parser.mockRejectedValue(err);

    const res = await send({ text: "pizza" });

    expect(res.status).toBe(504);
    const body = await res.json();
    expect(body.timeout).toBe(true);
  });

  it("spends both limiters before reading the request body", async () => {
    const order: string[] = [];
    route.rateLimit.mockImplementation(async () => {
      order.push("per-minute");
    });
    route.aiBudget.mockImplementation(async () => {
      order.push("daily");
    });

    // The body never parses: a 400 here proves the limits ran first.
    const res = await route.post(new Request(route.url, { method: "POST", body: "not json" }));

    expect(res.status).toBe(400);
    expect(order).toEqual(["per-minute", "daily"]);
  });

  itRefusesOverTheDailyBudget({
    send: () => send({ text: "pizza" }),
    aiBudget: route.aiBudget,
    work: route.parser,
  });

  it("returns 403 and invokes the parser zero times when the account is deleted", async () => {
    route.aiBudget.mockRejectedValue(new AppError("ACCOUNT_DELETED", ACCOUNT_DELETED_MESSAGE));

    const res = await send({ text: "pizza" });

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body).toEqual({ error: ACCOUNT_DELETED_MESSAGE });
    expect(route.parser).not.toHaveBeenCalled();
  });
}
