import type { ValidationResult } from "@/lib/expense-money";
import {
  arrayOf,
  exactKeys,
  fail,
  id,
  int,
  isRecord,
  nullableInt,
  nullableStr,
  ok,
  oneOf,
  pgBytea,
  type Path,
} from "@/lib/ledger/decode-expense";
import type { ActiveAccountKey, WireIssue } from "@/types/ledger";
import { equalBytes, fromPgBytea, toPgBytea, utf8 } from "@/lib/e2ee/bytes";
import { deviceLabel } from "@/lib/e2ee/device-label";
import { generateEncryptionKeyPair, hpkeOpen, hpkeSeal } from "@/lib/e2ee/hpke";
import { generateIdentityKeyPair, verifySignature } from "@/lib/e2ee/identity";
import { generateSymmetricKeyBytes } from "@/lib/e2ee/aead";
import {
  getPin,
  loadAccount,
  loadEpochKey,
  loadEpochKeyBytes,
  saveAccountBundle,
  saveEpochKey,
  setPin,
  type UnlockedAccount,
} from "@/lib/e2ee/keystore";
import { openInviteKeyring, sealInviteKeyring } from "@/lib/e2ee/invite-keyring";
import {
  KEYRING_WRAP_INFO,
  accountBundleBytes,
  endorsementMessage,
  keyringWrapAad,
  type KeyringEpochKey,
} from "@/lib/e2ee/labels";
import { safetyCode } from "@/lib/e2ee/safety-code";
import { detectE2eeSupport } from "@/lib/e2ee/support";
import { decodeDirectoryKeyRows, type DirectoryKeyRow } from "@/lib/sync/ledger-wire";
import { type ChangedIdentity, type ReshareTarget, reshareKey, useKeyStore } from "@/stores/key-store";
import { getAuthGeneration, getSupabase, rpc, rpcVoid } from "./client";
import { LedgerError } from "./errors";
import { forgetClaimTokensSealedBefore } from "@/lib/claim-token-cache";

export type TrustedKey = {
  userId: string;
  generation: number;
  identityPublicRaw: Uint8Array;
  encryptionPublicRaw: Uint8Array;
};

/**
 * `trusted` is null when the directory no longer matches this device's pin
 * (missing row or different bytes for the pinned generation): nothing is
 * trusted for that person until someone taps Liberar or verifies the code.
 */
export type IdentityView = { trusted: TrustedKey | null; newerUntrusted: { generation: number } | null };

export type WrapInput = {
  epoch: number;
  recipientId: string;
  recipientGeneration: number;
  sealed: string;
};

export type PendingReshareEntry = { groupId: string; userId: string; generation: number };

type RegisteredKeysResult = { generation: number; deviceId: string };

type KeyringGroupState = { groupId: string; currentEpoch: number; rotationRequiredAt: string | null };

type KeyringWrapRow = { groupId: string; epoch: number; sealed: string };

type MyKeyringState = {
  groups: KeyringGroupState[];
  wraps: KeyringWrapRow[];
  pending: PendingReshareEntry[];
};

type GroupKeyringMember = { userId: string; status: "invited" | "accepted"; generation: number | null };

type GroupKeyringState = {
  currentEpoch: number | null;
  rotationRequiredAt: string | null;
  members: GroupKeyringMember[];
};

type MyGroupWrap = { epoch: number; sealed: string };

const REGISTERED_KEYS_KEYS = ["generation", "deviceId"] as const;

// get_account_keys takes at most 100 ids per request (C9).
const ACCOUNT_KEYS_CHUNK = 100;

const KEYRING_GROUP_KEYS = ["groupId", "currentEpoch", "rotationRequiredAt"] as const;

const KEYRING_WRAP_KEYS = ["groupId", "epoch", "sealed"] as const;

const PENDING_RESHARE_KEYS = ["groupId", "userId", "generation"] as const;

const MY_KEYRING_STATE_KEYS = ["groups", "wraps", "pending"] as const;

const GROUP_KEYRING_STATE_KEYS = ["currentEpoch", "rotationRequiredAt", "members", "pending", "myWraps"] as const;

const GROUP_KEYRING_MEMBER_KEYS = ["userId", "status", "generation"] as const;

const GROUP_KEYRING_MEMBER_STATUSES = ["invited", "accepted"] as const;

const MY_GROUP_WRAP_KEYS = ["epoch", "sealed"] as const;

function decodeRegisteredKeys(
  raw: unknown,
  path: Path = [],
): ValidationResult<RegisteredKeysResult, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, REGISTERED_KEYS_KEYS, path);
  if (!keys.ok) return keys;
  const generation = int(raw.generation, [...path, "generation"]);
  if (!generation.ok) return generation;
  if (generation.value < 1) return fail([...path, "generation"]);
  const deviceId = id(raw.deviceId, [...path, "deviceId"]);
  if (!deviceId.ok) return deviceId;
  return ok({ generation: generation.value, deviceId: deviceId.value });
}

function decodeKeyringGroup(
  raw: unknown,
  path: Path = [],
): ValidationResult<KeyringGroupState, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, KEYRING_GROUP_KEYS, path);
  if (!keys.ok) return keys;
  const groupId = id(raw.groupId, [...path, "groupId"]);
  if (!groupId.ok) return groupId;
  const currentEpoch = int(raw.currentEpoch, [...path, "currentEpoch"]);
  if (!currentEpoch.ok) return currentEpoch;
  if (currentEpoch.value < 1) return fail([...path, "currentEpoch"]);
  const rotationRequiredAt = nullableStr(raw.rotationRequiredAt, [...path, "rotationRequiredAt"]);
  if (!rotationRequiredAt.ok) return rotationRequiredAt;
  return ok({
    groupId: groupId.value,
    currentEpoch: currentEpoch.value,
    rotationRequiredAt: rotationRequiredAt.value,
  });
}

function decodeKeyringWrap(
  raw: unknown,
  path: Path = [],
): ValidationResult<KeyringWrapRow, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, KEYRING_WRAP_KEYS, path);
  if (!keys.ok) return keys;
  const groupId = id(raw.groupId, [...path, "groupId"]);
  if (!groupId.ok) return groupId;
  const epoch = int(raw.epoch, [...path, "epoch"]);
  if (!epoch.ok) return epoch;
  if (epoch.value < 1) return fail([...path, "epoch"]);
  const sealed = pgBytea(raw.sealed, [...path, "sealed"]);
  if (!sealed.ok) return sealed;
  return ok({ groupId: groupId.value, epoch: epoch.value, sealed: sealed.value });
}

function decodePendingReshare(
  raw: unknown,
  path: Path = [],
): ValidationResult<PendingReshareEntry, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, PENDING_RESHARE_KEYS, path);
  if (!keys.ok) return keys;
  const groupId = id(raw.groupId, [...path, "groupId"]);
  if (!groupId.ok) return groupId;
  const userId = id(raw.userId, [...path, "userId"]);
  if (!userId.ok) return userId;
  const generation = int(raw.generation, [...path, "generation"]);
  if (!generation.ok) return generation;
  if (generation.value < 1) return fail([...path, "generation"]);
  return ok({ groupId: groupId.value, userId: userId.value, generation: generation.value });
}

function decodeMyKeyringState(
  raw: unknown,
  path: Path = [],
): ValidationResult<MyKeyringState, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, MY_KEYRING_STATE_KEYS, path);
  if (!keys.ok) return keys;
  const groups = arrayOf(raw.groups, [...path, "groups"], decodeKeyringGroup);
  if (!groups.ok) return groups;
  const wraps = arrayOf(raw.wraps, [...path, "wraps"], decodeKeyringWrap);
  if (!wraps.ok) return wraps;
  const pending = arrayOf(raw.pending, [...path, "pending"], decodePendingReshare);
  if (!pending.ok) return pending;
  return ok({ groups: groups.value, wraps: wraps.value, pending: pending.value });
}

function decodeGroupKeyringMember(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupKeyringMember, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, GROUP_KEYRING_MEMBER_KEYS, path);
  if (!keys.ok) return keys;
  const userId = id(raw.userId, [...path, "userId"]);
  if (!userId.ok) return userId;
  const status = oneOf(raw.status, GROUP_KEYRING_MEMBER_STATUSES, [...path, "status"]);
  if (!status.ok) return status;
  const generation = nullableInt(raw.generation, [...path, "generation"]);
  if (!generation.ok) return generation;
  if (generation.value !== null && generation.value < 1) return fail([...path, "generation"]);
  return ok({ userId: userId.value, status: status.value, generation: generation.value });
}

function decodeMyGroupWrap(raw: unknown, path: Path = []): ValidationResult<MyGroupWrap, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, MY_GROUP_WRAP_KEYS, path);
  if (!keys.ok) return keys;
  const epoch = int(raw.epoch, [...path, "epoch"]);
  if (!epoch.ok) return epoch;
  if (epoch.value < 1) return fail([...path, "epoch"]);
  const sealed = pgBytea(raw.sealed, [...path, "sealed"]);
  if (!sealed.ok) return sealed;
  return ok({ epoch: epoch.value, sealed: sealed.value });
}

function decodeGroupKeyringState(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupKeyringState, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, GROUP_KEYRING_STATE_KEYS, path);
  if (!keys.ok) return keys;
  const currentEpoch = nullableInt(raw.currentEpoch, [...path, "currentEpoch"]);
  if (!currentEpoch.ok) return currentEpoch;
  if (currentEpoch.value !== null && currentEpoch.value < 1) return fail([...path, "currentEpoch"]);
  const rotationRequiredAt = nullableStr(raw.rotationRequiredAt, [...path, "rotationRequiredAt"]);
  if (!rotationRequiredAt.ok) return rotationRequiredAt;
  const members = arrayOf(raw.members, [...path, "members"], decodeGroupKeyringMember);
  if (!members.ok) return members;
  const pending = arrayOf(raw.pending, [...path, "pending"], decodePendingReshare);
  if (!pending.ok) return pending;
  const myWraps = arrayOf(raw.myWraps, [...path, "myWraps"], decodeMyGroupWrap);
  if (!myWraps.ok) return myWraps;
  return ok({
    currentEpoch: currentEpoch.value,
    rotationRequiredAt: rotationRequiredAt.value,
    members: members.value,
  });
}

// Current epoch per group as of the last syncKeyrings run; the source of
// truth for currentEpochKey and releaseReshare between syncs.
const currentEpochs = new Map<string, number>();

// A group this device created after a sync's read started is missing from
// that read; the stamp keeps the sync from forgetting it.
let keyringClock = 0;
const localEpochStamps = new Map<string, number>();

const epochKeyCache = new Map<string, { generation: number; key: CryptoKey }>();

function epochsThrough(epoch: number): number[] {
  return Array.from({ length: epoch }, (_, index) => index + 1);
}

async function registerGeneration(userId: string): Promise<UnlockedAccount | null> {
  const auth = getAuthGeneration();
  const [identity, encryption] = await Promise.all([
    generateIdentityKeyPair(),
    generateEncryptionKeyPair(),
  ]);
  const registered = await rpc(
    "register_account_keys",
    {
      p_identity_public_key: toPgBytea(identity.publicRaw),
      p_encryption_public_key: toPgBytea(encryption.publicRaw),
      p_device_label: deviceLabel(navigator.userAgent),
    },
    decodeRegisteredKeys,
  );
  if (getAuthGeneration() !== auth) return null;
  await saveAccountBundle({
    userId,
    generation: registered.generation,
    bundle: accountBundleBytes(userId, registered.generation, identity.privatePkcs8, encryption.privatePkcs8),
  });
  if (getAuthGeneration() !== auth) return null;
  const account = await loadAccount(userId);
  if (getAuthGeneration() !== auth) return null;
  if (!account) throw new LedgerError("unknown");
  return account;
}

// The shell, the auth listener and a key-dependent write can all ask for the
// account at once; sharing one run per (auth generation, user) keeps a first
// device from registering two generations.
const ensuring = new Map<string, Promise<void>>();

export function ensureAccountKeys(userId: string): Promise<void> {
  const runKey = `${getAuthGeneration()}:${userId}`;
  const inFlight = ensuring.get(runKey);
  if (inFlight) return inFlight;
  const run = ensureAccountKeysOnce(userId).finally(() => ensuring.delete(runKey));
  ensuring.set(runKey, run);
  return run;
}

async function ensureAccountKeysOnce(userId: string): Promise<void> {
  const auth = getAuthGeneration();
  const store = useKeyStore.getState();
  if (store.account !== null && store.account.userId !== userId) store.setAccount(null);
  store.setUserId(userId);
  const support = await detectE2eeSupport();
  if (getAuthGeneration() !== auth) return;
  if (!support.ok) {
    useKeyStore.getState().setStatus("unsupported");
    return;
  }
  const local = await loadAccount(userId);
  if (getAuthGeneration() !== auth) return;
  if (local) {
    useKeyStore.getState().setAccount(local);
    useKeyStore.getState().setStatus("ready");
    return;
  }
  const rows = await fetchDirectoryRows([userId]);
  if (getAuthGeneration() !== auth) return;
  const active = rows.find((row) => row.userId === userId && row.supersededAt === null);
  if (!active) {
    const account = await registerGeneration(userId);
    if (!account) return;
    useKeyStore.getState().setAccount(account);
    useKeyStore.getState().setStatus("ready");
    return;
  }
  useKeyStore.getState().setStatus("needs_unlock");
}

/**
 * The signed-in account's keys for a write that needs them. A write can race
 * the shell's key check on a cold load, or run on a page outside the shell,
 * so it joins (or starts) the same check instead of failing. Keys of any
 * other account never sign or wrap for this session.
 */
async function unlockedAccount(): Promise<UnlockedAccount> {
  const userId = await sessionUserId();
  const loaded = useKeyStore.getState().account;
  if (loaded?.userId === userId) return loaded;
  await ensureAccountKeys(userId);
  const account = useKeyStore.getState().account;
  if (account?.userId !== userId) throw new LedgerError("account_locked");
  return account;
}

async function sessionUserId(): Promise<string> {
  const { data } = await getSupabase().auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) throw new LedgerError("unauthenticated");
  return userId;
}

/**
 * Registers keys for the session's account when it has none yet, so a first
 * join can enter a keyringed group; keys held only on another device leave
 * this one locked without failing.
 */
export async function ensureSessionAccountKeys(): Promise<void> {
  await ensureAccountKeys(await sessionUserId());
}

export async function fetchDirectoryRows(userIds: readonly string[]): Promise<DirectoryKeyRow[]> {
  const rows: DirectoryKeyRow[] = [];
  for (let index = 0; index < userIds.length; index += ACCOUNT_KEYS_CHUNK) {
    const part = await rpc(
      "get_account_keys",
      { p_user_ids: userIds.slice(index, index + ACCOUNT_KEYS_CHUNK) },
      decodeDirectoryKeyRows,
    );
    rows.push(...part);
  }
  return rows;
}

export async function startWithoutBackup(): Promise<void> {
  const userId = useKeyStore.getState().userId;
  if (!userId) throw new LedgerError("unauthenticated");
  useKeyStore.getState().setStatus("unlocking");
  let account: UnlockedAccount | null = null;
  try {
    account = await registerGeneration(userId);
  } catch (error) {
    useKeyStore.getState().setStatus("needs_unlock");
    throw error;
  }
  if (!account) return;
  useKeyStore.getState().setAccount(account);
  useKeyStore.getState().setStatus("ready");
}

export async function syncKeyrings(): Promise<void> {
  const account = useKeyStore.getState().account;
  if (!account) return;
  const auth = getAuthGeneration();
  const startedAt = ++keyringClock;
  const state = await rpc("get_my_keyring_state", {}, decodeMyKeyringState);
  if (getAuthGeneration() !== auth) return;
  const serverGroups = new Set(state.groups.map((group) => group.groupId));
  for (const groupId of [...currentEpochs.keys()]) {
    if (serverGroups.has(groupId)) continue;
    if ((localEpochStamps.get(groupId) ?? 0) > startedAt) continue;
    currentEpochs.delete(groupId);
  }
  // An epoch this device committed after the read started is newer than the read.
  const freshGroups = state.groups.filter((group) => (localEpochStamps.get(group.groupId) ?? 0) < startedAt);
  for (const group of freshGroups) {
    currentEpochs.set(group.groupId, group.currentEpoch);
  }
  forgetClaimTokensSealedBefore(new Map(freshGroups.map((group) => [group.groupId, group.currentEpoch])));
  for (const wrap of state.wraps) {
    if (getAuthGeneration() !== auth) return;
    try {
      const raw = await hpkeOpen({
        recipientKey: account.decryptionKey,
        recipientPublicRaw: account.encryptionPublicRaw,
        info: utf8(KEYRING_WRAP_INFO),
        aad: keyringWrapAad(wrap.groupId, wrap.epoch, account.userId, account.generation),
        sealed: fromPgBytea(wrap.sealed),
      });
      await saveEpochKey({ groupId: wrap.groupId, epoch: wrap.epoch, raw });
    } catch {
      // A wrap sealed for another generation or tampered en route is unusable; the group stays locked.
    }
  }
  if (getAuthGeneration() !== auth) return;
  const lockedGroupIds: string[] = [];
  for (const group of freshGroups) {
    const key = await epochKey(group.groupId, group.currentEpoch);
    if (!key) lockedGroupIds.push(group.groupId);
  }
  const rotationRequiredGroupIds = freshGroups
    .filter((group) => group.rotationRequiredAt !== null)
    .map((group) => group.groupId);
  const pendingReshares: Record<string, { userId: string; generation: number }[]> = {};
  for (const entry of state.pending) {
    (pendingReshares[entry.groupId] ??= []).push({
      userId: entry.userId,
      generation: entry.generation,
    });
  }
  if (getAuthGeneration() !== auth) return;
  useKeyStore.getState().setLockedGroupIds(lockedGroupIds);
  useKeyStore.getState().setRotationRequiredGroupIds(rotationRequiredGroupIds);
  useKeyStore.getState().setPendingReshares(pendingReshares);
  reconcileReshareActions(new Set(state.pending.map((entry) => reshareKey(entry))));
}

let broadcastSync: Promise<void> | null = null;
let broadcastSyncQueued = false;

/**
 * Runs one keyring sync for a burst of `keyring` broadcasts: at most one sync
 * in flight and one more for whatever arrived during it, never one per event.
 * Resolves once no request is left waiting.
 */
export function requestKeyringSync(): Promise<void> {
  if (broadcastSync) {
    broadcastSyncQueued = true;
    return broadcastSync;
  }
  broadcastSync = drainKeyringSyncs().finally(() => {
    broadcastSync = null;
  });
  return broadcastSync;
}

async function drainKeyringSyncs(): Promise<void> {
  do {
    broadcastSyncQueued = false;
    await syncKeyrings().catch((error: unknown) => {
      console.error("[keyring] a sync after a keyring broadcast failed:", error);
    });
  } while (broadcastSyncQueued);
}

export async function currentEpochKey(groupId: string): Promise<{ epoch: number; key: CryptoKey }> {
  const epoch = currentEpochs.get(groupId);
  if (epoch === undefined) throw new LedgerError("group_locked");
  const key = await epochKey(groupId, epoch);
  if (!key) throw new LedgerError("group_locked");
  return { epoch, key };
}

export async function epochKey(groupId: string, epoch: number): Promise<CryptoKey | null> {
  const cacheKey = `${groupId}:${epoch}`;
  const cached = epochKeyCache.get(cacheKey);
  if (cached && cached.generation === getAuthGeneration()) return cached.key;
  epochKeyCache.delete(cacheKey);
  const key = await loadEpochKey({ groupId, epoch });
  if (!key) return null;
  epochKeyCache.set(cacheKey, { generation: getAuthGeneration(), key });
  return key;
}

// The directory hides people who share no group with the caller, so the
// active key a handle lookup returned is the only way to wrap for a new
// contact. Kept per auth generation; the server stays the source of the key.
const contactKeys = new Map<string, { auth: number; row: DirectoryKeyRow }>();

export function rememberContactKey(userId: string, key: ActiveAccountKey | null): void {
  if (key === null) return;
  contactKeys.set(userId, {
    auth: getAuthGeneration(),
    row: {
      userId,
      generation: key.generation,
      identityPublicKey: key.identityPublicKey,
      encryptionPublicKey: key.encryptionPublicKey,
      endorsement: key.endorsement,
      createdAt: new Date().toISOString(),
      supersededAt: null,
    },
  });
}

export async function identitiesFor(userIds: string[]): Promise<Map<string, IdentityView>> {
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return new Map<string, IdentityView>();
  const auth = getAuthGeneration();
  return identityViews(unique, await fetchDirectoryRows(unique), auth);
}

async function identityViews(
  unique: readonly string[],
  serverRows: readonly DirectoryKeyRow[],
  auth: number,
): Promise<Map<string, IdentityView>> {
  const views = new Map<string, IdentityView>();
  const changed: Record<string, ChangedIdentity> = {};
  const cleared = new Set<string>();
  const rows = [...serverRows];
  for (const userId of unique) {
    const remembered = contactKeys.get(userId);
    if (remembered?.auth === auth && !rows.some((row) => row.userId === userId)) rows.push(remembered.row);
  }
  const rowsByUser = new Map<string, DirectoryKeyRow[]>();
  for (const row of rows) {
    const existing = rowsByUser.get(row.userId);
    if (existing) existing.push(row);
    else rowsByUser.set(row.userId, [row]);
  }
  for (const userId of unique) {
    const userRows = (rowsByUser.get(userId) ?? []).sort((a, b) => a.generation - b.generation);
    const active = userRows.find((row) => row.supersededAt === null);
    if (!active) continue;
    const keyOf = (row: DirectoryKeyRow): TrustedKey => ({
      userId,
      generation: row.generation,
      identityPublicRaw: fromPgBytea(row.identityPublicKey),
      encryptionPublicRaw: fromPgBytea(row.encryptionPublicKey),
    });
    const pin = await getPin(userId);
    let trustedRow: DirectoryKeyRow | null;
    let newPin: { userId: string; generation: number; identityPublicRaw: Uint8Array } | null = null;
    if (!pin) {
      trustedRow = active;
      newPin = { userId, generation: active.generation, identityPublicRaw: keyOf(active).identityPublicRaw };
    } else {
      const pinRow = userRows.find(
        (row) =>
          row.generation === pin.generation &&
          equalBytes(fromPgBytea(row.identityPublicKey), pin.identityPublicRaw),
      );
      trustedRow = pinRow ?? null;
      while (trustedRow !== null) {
        const current: DirectoryKeyRow = trustedRow;
        const next = userRows.find((row) => row.generation === current.generation + 1);
        if (!next || next.endorsement === null) break;
        const valid = await verifySignature(
          keyOf(current).identityPublicRaw,
          endorsementMessage(userId, next.generation, fromPgBytea(next.identityPublicKey), fromPgBytea(next.encryptionPublicKey)),
          fromPgBytea(next.endorsement),
        );
        if (!valid) break;
        trustedRow = next;
      }
      if (trustedRow !== null && trustedRow.generation !== pin.generation) {
        newPin = { userId, generation: trustedRow.generation, identityPublicRaw: keyOf(trustedRow).identityPublicRaw };
      }
    }
    if (newPin) {
      if (getAuthGeneration() !== auth) break;
      await setPin(newPin);
    }
    const trusted = trustedRow === null ? null : keyOf(trustedRow);
    const untrustedActive = trusted === null || active.generation > trusted.generation;
    views.set(userId, {
      trusted,
      newerUntrusted: untrustedActive ? { generation: active.generation } : null,
    });
    if (untrustedActive) changed[userId] = { generation: active.generation, endorsed: false };
    else if (pin && newPin) cleared.add(userId);
  }
  if (getAuthGeneration() === auth && (Object.keys(changed).length > 0 || cleared.size > 0)) {
    const store = useKeyStore.getState();
    const next = Object.entries({ ...store.changedIdentities, ...changed });
    store.setChangedIdentities(Object.fromEntries(next.filter(([userId]) => !cleared.has(userId))));
  }
  return views;
}

export async function refreshKeyringIdentities(userIds: string[]): Promise<void> {
  const self = useKeyStore.getState().account?.userId;
  const others = userIds.filter((userId) => userId !== self);
  if (others.length === 0) return;
  await identitiesFor(others);
}

export async function contactSecurityCode(userId: string): Promise<{ code: string; changed: boolean }> {
  const account = await unlockedAccount();
  const auth = getAuthGeneration();
  const rows = await fetchDirectoryRows([userId]);
  const active = rows.find((row) => row.userId === userId && row.supersededAt === null);
  const view = (await identityViews([userId], rows, auth)).get(userId);
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  if (!active || !view) throw new LedgerError("recipient_has_no_keys");
  const code = await safetyCode({
    userA: account.userId,
    identityA: account.identityPublicRaw,
    userB: userId,
    identityB: fromPgBytea(active.identityPublicKey),
  });
  const changed = view.newerUntrusted !== null || useKeyStore.getState().changedIdentities[userId] !== undefined;
  return { code, changed };
}

// A done release survives the reconciliation that first confirms its absence and clears on the next one.
const absentDone = new Set<string>();

function reconcileReshareActions(pendingKeys: ReadonlySet<string>): void {
  const { reshareActions, clearReshareAction } = useKeyStore.getState();
  for (const key of absentDone) {
    if (reshareActions[key] !== "done") absentDone.delete(key);
  }
  for (const [key, action] of Object.entries(reshareActions)) {
    if (action === "busy" || pendingKeys.has(key)) continue;
    if (action === "done" && !absentDone.has(key)) {
      absentDone.add(key);
      continue;
    }
    absentDone.delete(key);
    clearReshareAction(key);
  }
}

const releaseOwners = new Map<string, symbol>();

type ReleaseOutcome = "released" | "obsolete" | "stale" | "failed";

export async function releaseReshare(input: ReshareTarget): Promise<void> {
  const key = reshareKey(input);
  const current = useKeyStore.getState().reshareActions[key];
  if (current === "busy" || current === "done") return;
  const owner = Symbol(key);
  releaseOwners.set(key, owner);
  useKeyStore.getState().setReshareAction(key, "busy");
  const auth = getAuthGeneration();
  const outcome = await fulfillReshare(input, auth).catch((error: unknown): ReleaseOutcome => {
    if (getAuthGeneration() !== auth) return "stale";
    console.error("[keyring] releasing a reshare failed:", error);
    return "failed";
  });
  if (outcome === "released") settleRelease(key, owner, "done");
  else if (outcome === "failed") settleRelease(key, owner, "error");
  else settleRelease(key, owner, null);
  if (outcome === "released" || outcome === "obsolete") {
    await syncKeyrings().catch((error: unknown) => {
      console.error("[keyring] refreshing after a reshare failed:", error);
    });
  }
}

async function fulfillReshare(input: ReshareTarget, auth: number): Promise<ReleaseOutcome> {
  const currentEpoch = currentEpochs.get(input.groupId);
  if (currentEpoch === undefined) throw new LedgerError("group_locked");
  const rows = await fetchDirectoryRows([input.userId]);
  if (getAuthGeneration() !== auth) return "stale";
  const active = rows.find((row) => row.userId === input.userId && row.supersededAt === null);
  if (!active || active.generation !== input.generation) return "obsolete";
  const recipient: TrustedKey = {
    userId: input.userId,
    generation: active.generation,
    identityPublicRaw: fromPgBytea(active.identityPublicKey),
    encryptionPublicRaw: fromPgBytea(active.encryptionPublicKey),
  };
  const wraps = await wrapEpochsFor({ groupId: input.groupId, recipient, epochs: epochsThrough(currentEpoch) });
  if (getAuthGeneration() !== auth) return "stale";
  try {
    await rpcVoid("fulfill_reshare", {
      p_group_id: input.groupId,
      p_user_id: input.userId,
      p_generation: input.generation,
      p_wraps: wraps,
    });
  } catch (error) {
    if (error instanceof LedgerError && error.code === "request_obsolete") return "obsolete";
    throw error;
  }
  if (getAuthGeneration() !== auth) return "stale";
  await setPin({ userId: input.userId, generation: input.generation, identityPublicRaw: recipient.identityPublicRaw });
  return getAuthGeneration() === auth ? "released" : "stale";
}

function settleRelease(key: string, owner: symbol, next: "done" | "error" | null): void {
  if (releaseOwners.get(key) !== owner) return;
  releaseOwners.delete(key);
  const store = useKeyStore.getState();
  if (next === null) store.clearReshareAction(key);
  else store.setReshareAction(key, next);
}

export async function wrapEpochsFor(input: {
  groupId: string;
  recipient: TrustedKey;
  epochs: number[];
}): Promise<WrapInput[]> {
  const wraps: WrapInput[] = [];
  for (const epoch of input.epochs) {
    const raw = await loadEpochKeyBytes({ groupId: input.groupId, epoch });
    if (!raw) throw new LedgerError("group_locked");
    const sealed = await hpkeSeal({
      recipientPublicRaw: input.recipient.encryptionPublicRaw,
      info: utf8(KEYRING_WRAP_INFO),
      aad: keyringWrapAad(input.groupId, epoch, input.recipient.userId, input.recipient.generation),
      plaintext: raw,
    });
    wraps.push({
      epoch,
      recipientId: input.recipient.userId,
      recipientGeneration: input.recipient.generation,
      sealed: toPgBytea(sealed),
    });
  }
  return wraps;
}

export async function keyringWrapsForMembers(input: {
  groupId: string;
  epoch: number;
  raw: Uint8Array;
  memberIds: string[];
}): Promise<WrapInput[]> {
  const identities = await identitiesFor([...new Set(input.memberIds)]);
  const wraps: WrapInput[] = [];
  for (const memberId of input.memberIds) {
    const view = identities.get(memberId);
    if (!view) throw new LedgerError("recipient_has_no_keys");
    if (view.trusted === null) throw new LedgerError("identity_changed");
    const sealed = await hpkeSeal({
      recipientPublicRaw: view.trusted.encryptionPublicRaw,
      info: utf8(KEYRING_WRAP_INFO),
      aad: keyringWrapAad(input.groupId, input.epoch, memberId, view.trusted.generation),
      plaintext: input.raw,
    });
    wraps.push({
      epoch: input.epoch,
      recipientId: memberId,
      recipientGeneration: view.trusted.generation,
      sealed: toPgBytea(sealed),
    });
  }
  return wraps;
}

export type PendingGroupKeyring = { groupId: string; wraps: WrapInput[]; commit: () => Promise<void> };

/**
 * Mints the epoch-1 key for a group this device is about to create and wraps
 * it for every member (the creator included). `commit` stores the key locally
 * and must run only after the server accepted the group with these wraps.
 */
export async function newGroupKeyring(input: {
  groupId: string;
  memberIds: string[];
}): Promise<PendingGroupKeyring> {
  const account = await unlockedAccount();
  const raw = generateSymmetricKeyBytes();
  const memberIds = [...new Set([account.userId, ...input.memberIds])];
  const wraps = await keyringWrapsForMembers({ groupId: input.groupId, epoch: 1, raw, memberIds });
  return {
    groupId: input.groupId,
    wraps,
    commit: () => commitEpoch(input.groupId, 1, raw),
  };
}

async function commitEpoch(groupId: string, epoch: number, raw: Uint8Array): Promise<void> {
  await saveEpochKey({ groupId, epoch, raw });
  currentEpochs.set(groupId, epoch);
  localEpochStamps.set(groupId, ++keyringClock);
}

function clearRotationFlag(groupId: string): void {
  const store = useKeyStore.getState();
  if (!store.rotationRequiredGroupIds.includes(groupId)) return;
  store.setRotationRequiredGroupIds(store.rotationRequiredGroupIds.filter((flagged) => flagged !== groupId));
}

const rotations = new Map<string, Promise<boolean>>();

/**
 * Mints the next epoch for a group a departure flagged and wraps it for every
 * member still in it. Resolves true when this device rotated. Otherwise the
 * local keyring is brought up to the server's epoch where this account can
 * read it; an invited account cannot rotate and waits for a member.
 */
export function rotateGroupIfRequired(groupId: string): Promise<boolean> {
  const key = `${getAuthGeneration()}:${groupId}`;
  const running = rotations.get(key);
  if (running) return running;
  const rotation = rotateGroupOnce(groupId).finally(() => rotations.delete(key));
  rotations.set(key, rotation);
  return rotation;
}

async function rotateGroupOnce(groupId: string): Promise<boolean> {
  const account = await unlockedAccount();
  const auth = getAuthGeneration();
  try {
    return await rotateFromGroupState(groupId, account.userId, auth);
  } catch (error) {
    // Someone joined or was invited between the state read and the rotation.
    if (!(error instanceof LedgerError) || error.code !== "incomplete_wraps") throw error;
    return rotateFromGroupState(groupId, account.userId, auth);
  }
}

async function rotateFromGroupState(groupId: string, userId: string, auth: number): Promise<boolean> {
  const state = await rpc("get_group_keyring_state", { p_group_id: groupId }, decodeGroupKeyringState);
  if (getAuthGeneration() !== auth || state.currentEpoch === null) return false;
  if (state.rotationRequiredAt === null) {
    clearRotationFlag(groupId);
    if (currentEpochs.get(groupId) !== state.currentEpoch) await syncKeyrings();
    return false;
  }
  const isAccepted = state.members.some((member) => member.userId === userId && member.status === "accepted");
  if (!isAccepted) return false;
  const epoch = state.currentEpoch + 1;
  const raw = generateSymmetricKeyBytes();
  const memberIds = state.members.map((member) => member.userId);
  const wraps = await keyringWrapsForMembers({ groupId, epoch, raw, memberIds });
  if (getAuthGeneration() !== auth) return false;
  try {
    await rpcVoid("rotate_group_epoch", { p_group_id: groupId, p_expected_epoch: state.currentEpoch, p_wraps: wraps });
  } catch (error) {
    if (!(error instanceof LedgerError) || error.code !== "stale_epoch") throw error;
    await syncKeyrings();
    return false;
  }
  if (getAuthGeneration() !== auth) return true;
  await commitEpoch(groupId, epoch, raw);
  forgetClaimTokensSealedBefore(new Map([[groupId, epoch]]));
  clearRotationFlag(groupId);
  return true;
}

/**
 * Runs a keyed write once more after the server refused the epoch it was
 * sealed under: a flagged group moves to a new epoch first, a stale one
 * syncs the epoch another member minted.
 */
export async function withCurrentEpoch<T>(groupId: string, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (error) {
    if (!(error instanceof LedgerError)) throw error;
    if (error.code === "epoch_rotation_required") await rotateGroupIfRequired(groupId);
    else if (error.code === "stale_epoch") await syncKeyrings();
    else throw error;
    return write();
  }
}

/** Wraps every epoch this device holds for a group to the invitee's trusted key. */
export async function inviteeWraps(input: { groupId: string; inviteeId: string }): Promise<WrapInput[] | null> {
  await unlockedAccount();
  if (!currentEpochs.has(input.groupId)) await syncKeyrings();
  const currentEpoch = currentEpochs.get(input.groupId);
  if (currentEpoch === undefined) return null;
  const identity = (await identitiesFor([input.inviteeId])).get(input.inviteeId);
  if (!identity) throw new LedgerError("recipient_has_no_keys");
  if (identity.trusted === null) throw new LedgerError("identity_changed");
  return wrapEpochsFor({ groupId: input.groupId, recipient: identity.trusted, epochs: epochsThrough(currentEpoch) });
}

/**
 * Seals every epoch of a group under a fresh link key, synced first so the
 * link never carries an epoch the group has moved past; null for a group
 * without a keyring.
 */
export async function inviteLinkKeyring(
  groupId: string,
): Promise<{ linkKey: Uint8Array; sealed: Uint8Array; epoch: number } | null> {
  await unlockedAccount();
  await syncKeyrings();
  const currentEpoch = currentEpochs.get(groupId);
  if (currentEpoch === undefined) return null;
  const epochs: KeyringEpochKey[] = [];
  for (const epoch of epochsThrough(currentEpoch)) {
    const key = await loadEpochKeyBytes({ groupId, epoch });
    if (!key) throw new LedgerError("group_locked");
    epochs.push({ epoch, key });
  }
  return { ...(await sealInviteKeyring(groupId, epochs)), epoch: currentEpoch };
}

/**
 * Keeps the epoch keys an invite link carried and uploads this account's own
 * wraps for them, so the joiner's other devices open the group without
 * waiting for a member to release it. The keyring must cover exactly the
 * group's epochs 1..`currentEpoch` as the server reports them; a key this
 * device already holds is never replaced.
 */
export async function adoptInviteKeyring(input: {
  groupId: string;
  currentEpoch: number;
  linkKey: Uint8Array;
  sealed: Uint8Array;
}): Promise<void> {
  const account = await unlockedAccount();
  const auth = getAuthGeneration();
  const epochs = await openInviteKeyring(input.groupId, input.linkKey, input.sealed);
  if (epochs.length !== input.currentEpoch) throw new LedgerError("stale_epoch");
  const missing: KeyringEpochKey[] = [];
  for (const entry of epochs) {
    if (!(await loadEpochKeyBytes({ groupId: input.groupId, epoch: entry.epoch }))) missing.push(entry);
  }
  if (getAuthGeneration() !== auth || missing.length === 0) return;
  for (const { epoch, key } of missing) await saveEpochKey({ groupId: input.groupId, epoch, raw: key });
  const wraps = await wrapEpochsFor({
    groupId: input.groupId,
    recipient: {
      userId: account.userId,
      generation: account.generation,
      identityPublicRaw: account.identityPublicRaw,
      encryptionPublicRaw: account.encryptionPublicRaw,
    },
    epochs: missing.map((entry) => entry.epoch),
  });
  if (getAuthGeneration() !== auth) return;
  await rpcVoid("upload_self_wraps", { p_group_id: input.groupId, p_wraps: wraps });
}
