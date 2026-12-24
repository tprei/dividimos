import { NextResponse } from "next/server";
import { z } from "zod/mini";
import { MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS } from "@/ledger/domain/expense-limits";
import { MAX_EXPENSE_QUANTITY_MILLIUNITS } from "@/shared/kernel/quantity";
import { AppError } from "@/shared/backend/api-error";
import { isItemIcon, type ItemIcon } from "@/expenses/domain/item-icons";
import { classifyLlmFailure, LLM_FAILURE_MESSAGE } from "@/shared/backend/gemini-errors";
import { suggestSplitModes } from "@/expenses/server/suggest-claim-modes";
import { enforceAiBudget, enforceRateLimit } from "@/shared/backend/rate-limit";
import { createClient } from "@/shared/backend/supabase-server";
import { WireString } from "@/shared/kernel/wire";

export const runtime = "nodejs";
export const maxDuration = 10;

const MAX_ITEMS = 100;

function isBoundedDescription(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed.length > 0 &&
    Array.from(trimmed).length <= MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS
  );
}

const SplitModeItemSchema = z.object({
  description: WireString.check(z.refine(isBoundedDescription)),
  quantityMilliunits: z.int().check(z.gte(1), z.lte(MAX_EXPENSE_QUANTITY_MILLIUNITS)),
  icon: z.nullable(z.custom<ItemIcon>(isItemIcon)),
});

const SplitModesBodySchema = z.object({
  items: z.array(SplitModeItemSchema).check(z.minLength(1), z.maxLength(MAX_ITEMS)),
});

export async function POST(request: Request) {
  const supabase = await createClient();

  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  if (claimsError || !claimsData) {
    return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  }
  const userId = claimsData.claims.sub;

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json({ error: "Sugestão de divisão não configurada" }, { status: 503 });
  }

  try {
    await enforceRateLimit("receipt.split-modes", userId);
    await enforceAiBudget(userId);
  } catch (error) {
    if (error instanceof AppError && error.code === "ACCOUNT_DELETED") {
      return NextResponse.json({ error: error.message }, { status: 403 });
    }
    if (error instanceof AppError && error.code === "RATE_LIMIT_EXCEEDED") {
      return NextResponse.json({ error: error.message }, { status: 429 });
    }
    if (!(error instanceof AppError && error.code === "RATE_LIMIT_UNAVAILABLE")) {
      console.error("[receipt/split-modes] unexpected rate-limit failure:", error);
    }
    return NextResponse.json({ error: "Serviço temporariamente indisponível" }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Corpo da requisicao invalido" }, { status: 400 });
  }

  const parsed = SplitModesBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Itens inválidos" }, { status: 400 });
  }

  try {
    const modes = await suggestSplitModes(parsed.data.items, apiKey);
    return NextResponse.json({ modes });
  } catch (error) {
    const failure = classifyLlmFailure(error);
    if (failure.code !== "LLM_TIMEOUT") {
      console.error(`[receipt/split-modes] ${failure.code}:`, error);
    }
    return NextResponse.json(
      {
        error: LLM_FAILURE_MESSAGE[failure.code],
        code: failure.code,
        retryable: failure.retryable,
        timeout: failure.code === "LLM_TIMEOUT",
      },
      { status: failure.status },
    );
  }
}
