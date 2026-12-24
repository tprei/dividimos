import { NextResponse } from "next/server";
import { parseChatExpense } from "@/expenses/server/parse-typed-expense";
import { readExpenseText } from "@/expenses/server/read-expense-text";
import { aiRoute } from "@/shared/backend/ai-route";

export const runtime = "nodejs";
export const maxDuration = 10;

export const POST = aiRoute({
  name: "chat/parse",
  rateLimit: "chat.parse",
  notConfigured: "Chat parser nao configurado",
  readInput: readExpenseText,
  answer: async ({ text, members }, apiKey) => NextResponse.json(await parseChatExpense(text, apiKey, members)),
});
