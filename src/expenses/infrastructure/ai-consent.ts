import * as z from "zod/mini";
import { readAccountRecords } from "@/shared/device/account-records";
import { WireInt, WireString } from "@/shared/kernel/wire";

export const AI_CONSENT_VERSION = 1;
export const AI_CONSENT_KEY = "dividimos.ai.consent";

const AiConsentEntrySchema = z.object({ version: WireInt, grantedAt: WireString });

function writeAll(entries: Record<string, z.output<typeof AiConsentEntrySchema>>): boolean {
  try {
    localStorage.setItem(AI_CONSENT_KEY, JSON.stringify(entries));
    return true;
  } catch {
    return false;
  }
}

const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) listener();
}

export function hasAiConsent(accountId: string | null): boolean {
  if (!accountId) return false;
  return readAccountRecords(AI_CONSENT_KEY, AiConsentEntrySchema)[accountId]?.version === AI_CONSENT_VERSION;
}

export function grantAiConsent(accountId: string, now: Date = new Date()): boolean {
  const entries = readAccountRecords(AI_CONSENT_KEY, AiConsentEntrySchema);
  entries[accountId] = { version: AI_CONSENT_VERSION, grantedAt: now.toISOString() };
  const saved = writeAll(entries);
  if (saved) notifyListeners();
  return saved;
}

export function revokeAiConsent(accountId: string): void {
  const entries = readAccountRecords(AI_CONSENT_KEY, AiConsentEntrySchema);
  delete entries[accountId];
  writeAll(entries);
  notifyListeners();
}

export function subscribeAiConsent(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === AI_CONSENT_KEY) listener();
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

export function __resetAiConsentForTests(): void {
  try {
    localStorage.removeItem(AI_CONSENT_KEY);
  } catch {
    return;
  }
}
