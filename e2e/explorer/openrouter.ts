import * as z from "zod/mini";
import { decodeWire, JsonObject } from "../../src/shared/kernel/wire";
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

const UsageSchema = z.object({
  prompt_tokens: z.number(),
  completion_tokens: z.number(),
  cost: z.number().check(z.gte(0)),
});

const ToolCallSchema = z.object({
  id: z.string(),
  function: z.object({ name: z.string(), arguments: z.string() }),
});

const ChoiceSchema = z.object({
  message: z.object({
    content: z.optional(z.unknown()),
    tool_calls: z.optional(z.unknown()),
  }),
});

function parseUsage(value: unknown): Usage {
  if (!decodeWire(JsonObject, value).ok) {
    throw new Error("OpenRouter returned no usage for the call.");
  }
  const usage = decodeWire(UsageSchema, value);
  if (!usage.ok) throw new Error(`OpenRouter returned unusable usage: ${JSON.stringify(value)}`);
  return {
    promptTokens: usage.value.prompt_tokens,
    completionTokens: usage.value.completion_tokens,
    cost: usage.value.cost,
  };
}

function parseToolCalls(value: unknown): ModelToolCall[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error("OpenRouter returned tool_calls that is not an array.");
  return value.map((call: unknown): ModelToolCall => {
    const decoded = decodeWire(ToolCallSchema, call);
    if (!decoded.ok) {
      throw new Error(`OpenRouter returned a malformed tool call: ${JSON.stringify(call)}`);
    }
    return {
      id: decoded.value.id,
      type: "function",
      function: { name: decoded.value.function.name, arguments: decoded.value.function.arguments },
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
  const record = decodeWire(JsonObject, body);
  if (!record.ok) throw new Error("OpenRouter returned a body that is not an object.");
  request.onUsage(parseUsage(record.value.usage));
  const choice: unknown = Array.isArray(record.value.choices) ? record.value.choices[0] : undefined;
  const decodedChoice = decodeWire(ChoiceSchema, choice);
  if (!decodedChoice.ok) {
    throw new Error(`OpenRouter returned no message: ${JSON.stringify(body).slice(0, 500)}`);
  }
  const { content, tool_calls: toolCalls } = decodedChoice.value.message;
  return {
    content: typeof content === "string" ? content : null,
    toolCalls: parseToolCalls(toolCalls),
  };
}
