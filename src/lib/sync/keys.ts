import type { ValidationResult } from "@/lib/expense-money";
import {
  arrayOf,
  exactKeys,
  fail,
  id,
  int,
  isRecord,
  nullablePgBytea,
  nullableStr,
  ok,
  pgBytea,
  str,
  type Path,
} from "@/lib/ledger/decode-expense";
import type { WireIssue } from "@/types/ledger";
import { equalBytes, fromPgBytea, toPgBytea, utf8 } from "@/lib/e2ee/bytes";
import { deviceLabel } from "@/lib/e2ee/device-label";
import { generateEncryptionKeyPair, hpkeOpen, hpkeSeal } from "@/lib/e2ee/hpke";
import { generateIdentityKeyPair, verifySignature } from "@/lib/e2ee/identity";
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
import {
  KEYRING_WRAP_INFO,
  accountBundleBytes,
  endorsementMessage,
  keyringWrapAad,
} from "@/lib/e2ee/labels";
import { detectE2eeSupport } from "@/lib/e2ee/support";
import { type ChangedIdentity, useKeyStore } from "@/stores/key-store";
import { getAuthGeneration, rpc, rpcVoid } from "./client";
import { LedgerError } from "./errors";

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

type AccountKeyRow = {
  userId: string;
  generation: number;
  identityPublicKey: string;
  encryptionPublicKey: string;
  endorsement: string | null;
  createdAt: string;
  supersededAt: string | null;
};

type KeyringGroupState = { groupId: string; currentEpoch: number; rotationRequiredAt: string | null };

type KeyringWrapRow = { groupId: string; epoch: number; sealed: string };

type MyKeyringState = {
  groups: KeyringGroupState[];
  wraps: KeyringWrapRow[];
  pending: PendingReshareEntry[];
};

const REGISTERED_KEYS_KEYS = ["generation", "deviceId"] as const;

const ACCOUNT_KEY_ROW_KEYS = [
  "userId",
  "generation",
  "identityPublicKey",
  "encryptionPublicKey",
  "endorsement",
  "createdAt",
  "supersededAt",
] as const;

const KEYRING_GROUP_KEYS = ["groupId", "currentEpoch", "rotationRequiredAt"] as const;

const KEYRING_WRAP_KEYS = ["groupId", "epoch", "sealed"] as const;

const PENDING_RESHARE_KEYS = ["groupId", "userId", "generation"] as const;

const MY_KEYRING_STATE_KEYS = ["groups", "wraps", "pending"] as const;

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

function decodeAccountKeyRow(
  raw: unknown,
  path: Path = [],
): ValidationResult<AccountKeyRow, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ACCOUNT_KEY_ROW_KEYS, path);
  if (!keys.ok) return keys;
  const userId = id(raw.userId, [...path, "userId"]);
  if (!userId.ok) return userId;
  const generation = int(raw.generation, [...path, "generation"]);
  if (!generation.ok) return generation;
  if (generation.value < 1) return fail([...path, "generation"]);
  const identity = pgBytea(raw.identityPublicKey, [...path, "identityPublicKey"]);
  if (!identity.ok) return identity;
  const encryption = pgBytea(raw.encryptionPublicKey, [...path, "encryptionPublicKey"]);
  if (!encryption.ok) return encryption;
  const endorsement = nullablePgBytea(raw.endorsement, [...path, "endorsement"]);
  if (!endorsement.ok) return endorsement;
  const createdAt = str(raw.createdAt, [...path, "createdAt"]);
  if (!createdAt.ok) return createdAt;
  const supersededAt = nullableStr(raw.supersededAt, [...path, "supersededAt"]);
  if (!supersededAt.ok) return supersededAt;
  return ok({
    userId: userId.value,
    generation: generation.value,
    identityPublicKey: identity.value,
    encryptionPublicKey: encryption.value,
    endorsement: endorsement.value,
    createdAt: createdAt.value,
    supersededAt: supersededAt.value,
  });
}

function decodeAccountKeyRows(
  raw: unknown,
  path: Path = [],
): ValidationResult<AccountKeyRow[], WireIssue> {
  return arrayOf(raw, path, decodeAccountKeyRow);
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

// Current epoch per group as of the last syncKeyrings run; the source of
// truth for currentEpochKey and releaseReshare between syncs.
const currentEpochs = new Map<string, number>();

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

export async function ensureAccountKeys(userId: string): Promise<void> {
  useKeyStore.getState().setUserId(userId);
  const support = await detectE2eeSupport();
  if (!support.ok) {
    useKeyStore.getState().setStatus("unsupported");
    return;
  }
  const local = await loadAccount(userId);
  if (local) {
    useKeyStore.getState().setAccount(local);
    useKeyStore.getState().setStatus("ready");
    return;
  }
  const auth = getAuthGeneration();
  const rows = await rpc("get_account_keys", { p_user_ids: [userId] }, decodeAccountKeyRows);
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
  const state = await rpc("get_my_keyring_state", {}, decodeMyKeyringState);
  if (getAuthGeneration() !== auth) return;
  currentEpochs.clear();
  for (const group of state.groups) {
    currentEpochs.set(group.groupId, group.currentEpoch);
  }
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
  for (const group of state.groups) {
    const key = await epochKey(group.groupId, group.currentEpoch);
    if (!key) lockedGroupIds.push(group.groupId);
  }
  const pendingReshares: Record<string, { userId: string; generation: number }[]> = {};
  for (const entry of state.pending) {
    (pendingReshares[entry.groupId] ??= []).push({
      userId: entry.userId,
      generation: entry.generation,
    });
  }
  if (getAuthGeneration() !== auth) return;
  useKeyStore.getState().setLockedGroupIds(lockedGroupIds);
  useKeyStore.getState().setPendingReshares(pendingReshares);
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

export async function identitiesFor(userIds: string[]): Promise<Map<string, IdentityView>> {
  const views = new Map<string, IdentityView>();
  const changed: Record<string, ChangedIdentity> = {};
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return views;
  const auth = getAuthGeneration();
  const rows = await rpc("get_account_keys", { p_user_ids: unique }, decodeAccountKeyRows);
  const rowsByUser = new Map<string, AccountKeyRow[]>();
  for (const row of rows) {
    const existing = rowsByUser.get(row.userId);
    if (existing) existing.push(row);
    else rowsByUser.set(row.userId, [row]);
  }
  for (const userId of unique) {
    const userRows = (rowsByUser.get(userId) ?? []).sort((a, b) => a.generation - b.generation);
    const active = userRows.find((row) => row.supersededAt === null);
    if (!active) continue;
    const keyOf = (row: AccountKeyRow): TrustedKey => ({
      userId,
      generation: row.generation,
      identityPublicRaw: fromPgBytea(row.identityPublicKey),
      encryptionPublicRaw: fromPgBytea(row.encryptionPublicKey),
    });
    const pin = await getPin(userId);
    let trustedRow: AccountKeyRow | null;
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
        const current: AccountKeyRow = trustedRow;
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
  }
  if (getAuthGeneration() === auth && Object.keys(changed).length > 0) {
    const store = useKeyStore.getState();
    store.setChangedIdentities({ ...store.changedIdentities, ...changed });
  }
  return views;
}

export async function releaseReshare(input: {
  groupId: string;
  userId: string;
  generation: number;
}): Promise<void> {
  const currentEpoch = currentEpochs.get(input.groupId);
  if (currentEpoch === undefined) throw new LedgerError("group_locked");
  const auth = getAuthGeneration();
  const rows = await rpc("get_account_keys", { p_user_ids: [input.userId] }, decodeAccountKeyRows);
  const row = rows.find(
    (candidate) => candidate.userId === input.userId && candidate.generation === input.generation,
  );
  if (!row) throw new LedgerError("request_obsolete");
  const identityPublicRaw = fromPgBytea(row.identityPublicKey);
  if (getAuthGeneration() !== auth) return;
  await setPin({ userId: input.userId, generation: input.generation, identityPublicRaw });
  const wraps = await wrapEpochsFor({
    groupId: input.groupId,
    recipient: {
      userId: input.userId,
      generation: input.generation,
      identityPublicRaw,
      encryptionPublicRaw: fromPgBytea(row.encryptionPublicKey),
    },
    epochs: epochsThrough(currentEpoch),
  });
  await rpcVoid("fulfill_reshare", {
    p_group_id: input.groupId,
    p_user_id: input.userId,
    p_generation: input.generation,
    p_wraps: wraps,
  });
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
