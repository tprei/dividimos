import { NextResponse } from "next/server";
import * as z from "zod/mini";
import { isItemIcon, type ItemIcon } from "@/expenses/domain/item-icons";
import { suggestSplitModes } from "@/expenses/server/suggest-claim-modes";
import { MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS } from "@/ledger/domain/expense-limits";
import { aiRoute } from "@/shared/backend/ai-route";
import { refusal } from "@/shared/backend/api-route";
import { MAX_EXPENSE_QUANTITY_MILLIUNITS } from "@/shared/kernel/quantity";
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

const ItemSchema = z.object({
  description: WireString.check(z.refine(isBoundedDescription)),
  quantityMilliunits: z.int().check(z.gte(1), z.lte(MAX_EXPENSE_QUANTITY_MILLIUNITS)),
  icon: z.nullable(z.custom<ItemIcon>(isItemIcon)),
});

const BodySchema = z.object({
  items: z.array(ItemSchema).check(z.minLength(1), z.maxLength(MAX_ITEMS)),
});

async function readItems(request: Request): Promise<z.output<typeof BodySchema> | Response> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return refusal("Corpo da requisicao invalido", 400);
  }
  const body = BodySchema.safeParse(raw);
  return body.success ? body.data : refusal("Itens inválidos", 400);
}

export const POST = aiRoute({
  name: "receipt/split-modes",
  rateLimit: "receipt.split-modes",
  notConfigured: "Sugestão de divisão não configurada",
  readInput: readItems,
  answer: async ({ items }, apiKey) => NextResponse.json({ modes: await suggestSplitModes(items, apiKey) }),
});
