import { z } from "zod/mini";
import { fetchWithDeadline } from "@/expenses/application/scan-receipt";
import type { ReceiptItem } from "@/expenses/server/read-receipt";
import type { AssignmentItemSplitMode } from "@/expenses/domain/claim-mode";

export const SPLIT_MODE_SUGGESTION_DEADLINE_MS = 3000;

const SplitModesResponseSchema = z.object({
  modes: z.array(z.enum(["per_unit", "shared"])),
});

export async function requestSplitModes(
  items: readonly ReceiptItem[],
  signal?: AbortSignal,
): Promise<AssignmentItemSplitMode[]> {
  const { promise: expired, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(
    () => reject(new DOMException("deadline", "TimeoutError")),
    SPLIT_MODE_SUGGESTION_DEADLINE_MS,
  );
  try {
    return await Promise.race([loadSplitModes(items, signal), expired]);
  } finally {
    clearTimeout(timer);
  }
}

async function loadSplitModes(
  items: readonly ReceiptItem[],
  signal?: AbortSignal,
): Promise<AssignmentItemSplitMode[]> {
  const res = await fetchWithDeadline(
    "/api/receipt/split-modes",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        items: items.map((item) => ({
          description: item.description,
          quantityMilliunits: item.quantity,
          icon: item.icon ?? null,
        })),
      }),
    },
    SPLIT_MODE_SUGGESTION_DEADLINE_MS,
    signal,
  );
  if (!res.ok) {
    throw new Error(`Erro ${res.status}`);
  }
  const { modes } = SplitModesResponseSchema.parse(await res.json());
  if (modes.length !== items.length) {
    throw new Error("Resposta incompleta");
  }
  return modes;
}
