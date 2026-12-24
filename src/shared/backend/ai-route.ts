import { NextResponse } from "next/server";
import { AppError } from "@/shared/backend/api-error";
import { refusal, signedInRoute } from "@/shared/backend/api-route";
import { classifyLlmFailure, LLM_FAILURE_MESSAGE } from "@/shared/backend/gemini-errors";
import { enforceAiBudget, enforceRateLimit, type RateLimitBucket } from "@/shared/backend/rate-limit";

type AiRoute<Input> = {
  /** Path under /api, used in the server log. */
  name: string;
  rateLimit: RateLimitBucket;
  notConfigured: string;
  refuseBeforeSpending?: (request: Request) => Response | null;
  readInput: (request: Request) => Promise<Input | Response>;
  answer: (input: Input, apiKey: string) => Promise<Response>;
};

/**
 * A route that pays for a model call. The per-minute token and the daily
 * budget are spent before any body byte is read.
 */
export function aiRoute<Input extends object>(route: AiRoute<Input>): (request: Request) => Promise<Response> {
  return signedInRoute(async (request, userId) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) return refusal(route.notConfigured, 503);

    const refused = route.refuseBeforeSpending?.(request) ?? (await refuseOverLimit(route, userId));
    if (refused) return refused;

    const input = await route.readInput(request);
    if (input instanceof Response) return input;

    try {
      return await route.answer(input, apiKey);
    } catch (error) {
      return modelFailure(route.name, error);
    }
  });
}

async function refuseOverLimit(
  { name, rateLimit }: Pick<AiRoute<never>, "name" | "rateLimit">,
  userId: string,
): Promise<Response | null> {
  try {
    await enforceRateLimit(rateLimit, userId);
    await enforceAiBudget(userId);
    return null;
  } catch (error) {
    const code = error instanceof AppError ? error.code : null;
    if (error instanceof AppError && code === "ACCOUNT_DELETED") return refusal(error.message, 403);
    if (error instanceof AppError && code === "RATE_LIMIT_EXCEEDED") return refusal(error.message, 429);
    if (code !== "RATE_LIMIT_UNAVAILABLE") {
      console.error(`[${name}] unexpected rate-limit failure:`, error);
    }
    return refusal("Serviço temporariamente indisponível", 503);
  }
}

function modelFailure(name: string, error: unknown): Response {
  const failure = classifyLlmFailure(error);
  const timeout = failure.code === "LLM_TIMEOUT";
  if (!timeout) {
    // Logged server-side only: provider text must never reach the client.
    console.error(`[${name}] ${failure.code}:`, error);
  }
  return NextResponse.json(
    { error: LLM_FAILURE_MESSAGE[failure.code], code: failure.code, retryable: failure.retryable, timeout },
    { status: failure.status },
  );
}
