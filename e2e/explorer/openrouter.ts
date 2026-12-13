import { isRecord } from "../../src/lib/ledger/decode-expense";
import type { Usage } from "./run-report";
import { tools } from "./tool-calls";

const CHAT_COMPLETIONS_URL = "https://openrouter.ai/api/v1/chat/completions";
const REQUEST_TIMEOUT_MS = 60_000;

export interface ModelToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ToolResult {
  role: "tool";
  tool_call_id: string;
  content: string;
}

export type Message =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ModelToolCall[] }
  | ToolResult;

export interface ModelTurn {
  content: string | null;
  toolCalls: ModelToolCall[];
}

function parseUsage(value: unknown): Usage {
  if (!isRecord(value)) throw new Error("OpenRouter returned no usage for the call.");
  const { prompt_tokens: promptTokens, completion_tokens: completionTokens, cost } = value;
  if (
    typeof promptTokens !== "number" ||
    typeof completionTokens !== "number" ||
    typeof cost !== "number" ||
    !Number.isFinite(cost) ||
    cost < 0
  ) {
    throw new Error(`OpenRouter returned unusable usage: ${JSON.stringify(value)}`);
  }
  return { promptTokens, completionTokens, cost };
}

function parseToolCalls(value: unknown): ModelToolCall[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error("OpenRouter returned tool_calls that is not an array.");
  return value.map((call: unknown): ModelToolCall => {
    if (
      !isRecord(call) ||
      typeof call.id !== "string" ||
      !isRecord(call.function) ||
      typeof call.function.name !== "string" ||
      typeof call.function.arguments !== "string"
    ) {
      throw new Error(`OpenRouter returned a malformed tool call: ${JSON.stringify(call)}`);
    }
    return {
      id: call.id,
      type: "function",
      function: { name: call.function.name, arguments: call.function.arguments },
    };
  });
}

export async function askModel(request: {
  apiKey: string;
  model: string;
  reasoningEffort: "none" | "low";
  messages: readonly Message[];
  signal: AbortSignal;
  onUsage: (usage: Usage) => void;
}): Promise<ModelTurn> {
  const response = await fetch(CHAT_COMPLETIONS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${request.apiKey}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
    body: JSON.stringify({
      model: request.model,
      messages: request.messages,
      tools,
      tool_choice: "required",
      parallel_tool_calls: false,
      reasoning: { effort: request.reasoningEffort },
      max_tokens: 2_048,
      provider: { require_parameters: true },
    }),
  });
  if (!response.ok) {
    throw new Error(`OpenRouter answered HTTP ${response.status}: ${(await response.text()).slice(0, 500)}`);
  }
  const body: unknown = await response.json();
  if (!isRecord(body)) throw new Error("OpenRouter returned a body that is not an object.");
  request.onUsage(parseUsage(body.usage));
  const choice: unknown = Array.isArray(body.choices) ? body.choices[0] : undefined;
  if (!isRecord(choice) || !isRecord(choice.message)) {
    throw new Error(`OpenRouter returned no message: ${JSON.stringify(body).slice(0, 500)}`);
  }
  const { content, tool_calls: toolCalls } = choice.message;
  return {
    content: typeof content === "string" ? content : null,
    toolCalls: parseToolCalls(toolCalls),
  };
}
