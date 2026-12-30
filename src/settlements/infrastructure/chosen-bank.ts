import { BANKS, type Bank, type BankId } from "@/settlements/domain/bank";
import { getSupabaseStorageNamespace } from "@/shared/backend/storage-namespace";

function storageKey(userId: string): string {
  return `dividimos-bank:${getSupabaseStorageNamespace()}:${userId}`;
}

function readKey(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** The bank this person opens on this phone. Null when there is none yet, or the list no longer has it. */
export function readChosenBank(userId: string): Bank | null {
  const stored = readKey(storageKey(userId));
  return BANKS.find(({ id }) => id === stored) ?? null;
}

export function rememberChosenBank(userId: string, bankId: BankId): void {
  const key = storageKey(userId);
  try {
    localStorage.setItem(key, bankId);
  } catch {
    // Storage is blocked, so it asks again next time.
  }
}

export function removeChosenBank(userId: string): void {
  localStorage.removeItem(storageKey(userId));
}
