import type { ChatExpenseResult } from "@/expenses/server/parse-typed-expense";
import { networkFailure, pageLeavesSoFar } from "@/shared/backend/request-lifecycle";

const FAILURE_FALLBACK = "Erro ao processar mensagem";

/**
 * Parses a chat message into an expense draft through /api/chat/parse.
 * Transport failures throw `RequestError("network")`; refusals carry the
 * route's PT-BR message for the caller to display.
 */
export async function parseChatExpenseMessage(input: {
  text: string;
  members?: { handle: string; name: string }[];
  signal?: AbortSignal;
}): Promise<ChatExpenseResult> {
  const requestedAt = pageLeavesSoFar();
  let response: Response;
  try {
    response = await fetch("/api/chat/parse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: input.text, members: input.members }),
      signal: input.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") throw error;
    throw networkFailure(error, requestedAt);
  }

  if (!response.ok) {
    const body = (await response.json()) as { error?: string };
    throw new Error(body.error ?? FAILURE_FALLBACK);
  }
  return (await response.json()) as ChatExpenseResult;
}