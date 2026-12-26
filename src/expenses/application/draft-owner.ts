import { useDraftStore } from "@/expenses/application/draft-store";

// The live key belongs to the bill store's persist config (it carries the
// Supabase storage namespace); derive it so a rename there cannot strand drafts.
function liveDraftKey(): string {
  return useDraftStore.persist.getOptions().name ?? "dividimos-draft";
}

const OWNER_KEY = "dividimos-draft-owner";

function archiveKey(userId: string): string {
  return `${liveDraftKey()}:${userId}`;
}

function readRaw(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeRaw(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private mode or quota: the in-memory reset still isolates the accounts.
  }
}

function removeRaw(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Best effort; the in-memory reset already isolated the accounts.
  }
}

export function removeAccountDraft(userId: string): void {
  window.localStorage.removeItem(archiveKey(userId));
  const owner = getDraftOwner();
  if (owner === null || owner === userId) {
    window.localStorage.removeItem(liveDraftKey());
    window.localStorage.removeItem(OWNER_KEY);
  }
}

export function getDraftOwner(): string | null {
  return readRaw(OWNER_KEY);
}

export function setDraftOwner(userId: string): void {
  writeRaw(OWNER_KEY, userId);
}

export function archiveCurrentDraft(userId: string | null): void {
  // A draft without an owner is never assigned to the account leaving the
  // device; it is dropped instead.
  const owner = getDraftOwner();
  if (owner !== null) {
    const live = owner === userId ? serializeLiveDraft() : readRaw(liveDraftKey());
    if (live !== null) writeRaw(archiveKey(owner), live);
  }
  removeRaw(liveDraftKey());
  removeRaw(OWNER_KEY);
}

// Serializes through the store's own persist config so the archived envelope
// and the live persist key can never drift apart.
function serializeLiveDraft(): string | null {
  const state = useDraftStore.getState();
  if (state.expense === null) return readRaw(liveDraftKey());
  const { partialize, version } = useDraftStore.persist.getOptions();
  if (!partialize) return readRaw(liveDraftKey());
  try {
    return JSON.stringify({ state: partialize(state), version });
  } catch {
    return readRaw(liveDraftKey());
  }
}

/** Opens the draft of the account that is signed in, and keeps another account's draft for its return. */
export function openAccountDraft(userId: string): void {
  const owner = getDraftOwner();
  const { expense } = useDraftStore.getState();
  if (owner === userId) {
    if (expense === null) void useDraftStore.persist.rehydrate();
    return;
  }
  if (owner === null && expense !== null) {
    setDraftOwner(userId);
    return;
  }
  if (owner !== null) archiveCurrentDraft(owner);
  useDraftStore.getState().reset();
  const archived = readRaw(archiveKey(userId));
  if (archived !== null) {
    writeRaw(liveDraftKey(), archived);
    removeRaw(archiveKey(userId));
    void useDraftStore.persist.rehydrate();
  }
  setDraftOwner(userId);
}

