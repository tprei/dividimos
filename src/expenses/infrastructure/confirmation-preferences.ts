import * as z from "zod/mini";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";

const ScanDraftChoiceValue = z.enum(["ask", "replace", "keep"]);
export type ScanDraftChoice = z.output<typeof ScanDraftChoiceValue>;

export interface ConfirmationPreferences {
  confirmVoidSettlement: boolean;
  scanDraftChoice: ScanDraftChoice;
}

const DEFAULT_CONFIRMATION_PREFERENCES: ConfirmationPreferences = {
  confirmVoidSettlement: true,
  scanDraftChoice: "ask",
};

const StoredPreferences = z.object({
  confirmVoidSettlement: z.catch(z.boolean(), DEFAULT_CONFIRMATION_PREFERENCES.confirmVoidSettlement),
  scanDraftChoice: z.catch(ScanDraftChoiceValue, DEFAULT_CONFIRMATION_PREFERENCES.scanDraftChoice),
});

export function isScanDraftChoice(value: string): value is ScanDraftChoice {
  return ScanDraftChoiceValue.safeParse(value).success;
}

function getStorageKey(userId: string): string {
  return `dividimos-prefs:${getSupabaseStorageNamespace()}:${userId}`;
}

export function removeConfirmationPreferences(userId: string): void {
  localStorage.removeItem(getStorageKey(userId));
}

export function readConfirmationPreferences(userId: string): ConfirmationPreferences {
  if (typeof window === "undefined" || !userId) {
    return { ...DEFAULT_CONFIRMATION_PREFERENCES };
  }

  try {
    const raw = window.localStorage.getItem(getStorageKey(userId));
    const stored = StoredPreferences.safeParse(raw ? JSON.parse(raw) : null);
    return stored.success ? stored.data : { ...DEFAULT_CONFIRMATION_PREFERENCES };
  } catch {
    return { ...DEFAULT_CONFIRMATION_PREFERENCES };
  }
}

export function updateConfirmationPreferences(
  userId: string,
  patch: Partial<ConfirmationPreferences>,
): ConfirmationPreferences {
  const current = readConfirmationPreferences(userId);

  const updated: ConfirmationPreferences = {
    confirmVoidSettlement:
      typeof patch.confirmVoidSettlement === "boolean" ? patch.confirmVoidSettlement : current.confirmVoidSettlement,
    scanDraftChoice:
      patch.scanDraftChoice !== undefined && isScanDraftChoice(patch.scanDraftChoice)
        ? patch.scanDraftChoice
        : current.scanDraftChoice,
  };

  if (typeof window !== "undefined" && userId) {
    try {
      const key = getStorageKey(userId);
      window.localStorage.setItem(key, JSON.stringify(updated));
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }

  return updated;
}
