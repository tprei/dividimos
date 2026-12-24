import { OpaqueStoredObject } from "@/shared/kernel/storage-wire";

/**
 * Durable record of which accounts turned on notification previews in this browser.
 *
 * A preview puts the group name on the lock screen, so it is its own explicit choice,
 * per account and per browser. Notification permission and push delivery do not imply it.
 */
const CONSENT_KEY = "dividimos.push.preview";

function readAll(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(CONSENT_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    const stored = OpaqueStoredObject.safeParse(parsed);
    if (!stored.success) return {};
    const entries: Record<string, boolean> = {};
    for (const [accountId, value] of Object.entries(stored.data)) {
      if (typeof value === "boolean") entries[accountId] = value;
    }
    return entries;
  } catch {
    return {};
  }
}

function writeAll(entries: Record<string, boolean>): void {
  localStorage.setItem(CONSENT_KEY, JSON.stringify(entries));
}

const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) listener();
}

/** Has this account turned previews on in this browser? Unreadable storage counts as no. */
export function hasWebPushPreviewConsent(accountId: string | null): boolean {
  if (!accountId) return false;
  return readAll()[accountId] === true;
}

/** Throws when the browser refuses the write: a choice that did not persist must not look granted. */
export function grantWebPushPreviewConsent(accountId: string): void {
  writeAll({ ...readAll(), [accountId]: true });
  notifyListeners();
}

export function revokeWebPushPreviewConsent(accountId: string): void {
  const entries = readAll();
  delete entries[accountId];
  writeAll(entries);
  notifyListeners();
}

/** Fires for choices made in this tab and, through the storage event, in other tabs. */
export function subscribeWebPushPreviewConsent(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === CONSENT_KEY) listener();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

/** Previews need the browser's permission to show notifications at all. */
export function webPushPermissionGranted(): boolean {
  return typeof Notification !== "undefined" && Notification.permission === "granted";
}

/** Test seam: forget every recorded choice. */
export function __resetWebPushPreviewConsentForTests(): void {
  localStorage.removeItem(CONSENT_KEY);
}
