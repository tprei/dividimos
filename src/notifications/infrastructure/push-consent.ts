import { readAccountRecords } from "@/shared/device/account-records";
import { WireBool } from "@/shared/kernel/wire";

/**
 * Durable record of which accounts asked for push on this device.
 *
 * OS permission is not consent: it survives an in-app opt-out, and older
 * Android versions report it granted without ever asking. Inferring opt-in
 * from permission alone silently re-enrolled people who had turned push off.
 */
const CONSENT_KEY = "dividimos.push.consent";

function writeAll(entries: Record<string, boolean>): void {
  try {
    localStorage.setItem(CONSENT_KEY, JSON.stringify(entries));
  } catch {
    // Consent is best-effort storage: a private-mode browser still works for
    // this session, it just cannot remember the choice.
  }
}

export function removeNativePushConsent(accountId: string): void {
  const entries = readAccountRecords(CONSENT_KEY, WireBool);
  delete entries[accountId];
  if (Object.keys(entries).length === 0) {
    localStorage.removeItem(CONSENT_KEY);
    return;
  }
  writeAll(entries);
}

/** Has this account opted in to push on this device? */
export function hasNativePushConsent(accountId: string | null): boolean {
  if (!accountId) return false;
  return readAccountRecords(CONSENT_KEY, WireBool)[accountId] === true;
}

/** Record this account's explicit choice on this device. */
export function setNativePushConsent(accountId: string | null, granted: boolean): void {
  if (!accountId) return;
  const entries = readAccountRecords(CONSENT_KEY, WireBool);
  entries[accountId] = granted;
  writeAll(entries);
}

/** Test seam: forget every recorded choice. */
export function __resetNativePushConsentForTests(): void {
  try {
    localStorage.removeItem(CONSENT_KEY);
  } catch {
    // Nothing stored, nothing to clear.
  }
}
