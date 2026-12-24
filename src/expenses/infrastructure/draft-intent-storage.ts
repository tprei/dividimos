import { z } from "zod/mini";
import { WireId, WireInt } from "@/shared/kernel/wire";

type EditIntent = { kind: "edit"; expenseId: string; expectedVersionNo: number; draftKey: string };

export type DraftIntent = { kind: "create"; draftKey: string } | EditIntent;

export const DRAFT_INTENT_KEY = "dividimos-wizard-intent";

const DraftIntentSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("create"), draftKey: WireId }),
  z.object({
    kind: z.literal("edit"),
    draftKey: WireId,
    expenseId: WireId,
    expectedVersionNo: WireInt.check(z.gte(0)),
  }),
]);

function isValidDraftIntent(val: unknown): val is DraftIntent {
  return DraftIntentSchema.safeParse(val).success;
}

export function readDraftIntent(): DraftIntent | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(DRAFT_INTENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!isValidDraftIntent(parsed)) {
      window.localStorage.removeItem(DRAFT_INTENT_KEY);
      return null;
    }
    return parsed;
  } catch {
    try {
      window.localStorage.removeItem(DRAFT_INTENT_KEY);
    } catch {
      // ignore
    }
    return null;
  }
}

export function readEditIntent(draftId: string): EditIntent | null {
  const intent = readDraftIntent();
  return intent?.kind === "edit" && intent.expenseId === draftId ? intent : null;
}

/** An edit left open is never the start of a new bill. */
export function isSavedEdit(draft: { id: string } | null): boolean {
  return draft !== null && readEditIntent(draft.id) !== null;
}

export function writeDraftIntent(intent: DraftIntent): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DRAFT_INTENT_KEY, JSON.stringify(intent));
  } catch {
    // ignore
  }
}

export function clearDraftIntent(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(DRAFT_INTENT_KEY);
  } catch {
    // ignore
  }
}
