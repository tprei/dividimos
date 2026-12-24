import { NextResponse } from "next/server";
import { parseVoiceExpense } from "@/expenses/server/parse-spoken-expense";
import { readExpenseText } from "@/expenses/server/read-expense-text";
import { aiRoute } from "@/shared/backend/ai-route";

export const runtime = "nodejs";
export const maxDuration = 10;

export const POST = aiRoute({
  name: "voice/parse",
  rateLimit: "voice.parse",
  notConfigured: "Reconhecimento de voz nao configurado",
  readInput: readExpenseText,
  answer: async ({ text, members }, apiKey) => NextResponse.json(await parseVoiceExpense(text, apiKey, members)),
});
