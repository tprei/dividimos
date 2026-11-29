import { Capacitor } from "@capacitor/core";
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
import { type EpochProof, makeEpochProof, verifyEpochProof } from "@/lib/e2ee/epoch-proof";
import { generateEncryptionKeyPair, hpkeOpen, hpkeSeal } from "@/lib/e2ee/hpke";
import { generateIdentityKeyPair, sign, verifySignature } from "@/lib/e2ee/identity";
import { generateSymmetricKeyBytes, importAeadKey } from "@/lib/e2ee/aead";
import {
  advancePin,
  clearPendingDeviceHandover,
  getPin,
  getVerificationPin,
  listEpochs,
  loadAccount,
  loadPendingDeviceHandover,
  validateAccountBundle,
  loadEpochKeyBytes,
  saveAccountBundle,
  saveEpochKey,
  savePendingDeviceHandover,
  setVerificationPin,
  type PendingDeviceHandover,
  type UnlockedAccount,
  type PinRecord,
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
import { getAuthGeneration, getSupabase, onAuthGenerationChange, rpc, rpcVoid } from "./client";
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

export type RotationBlocker =
  | { code: "identity_changed" | "recipient_has_no_keys"; memberId: string | null }
  | { code: "rotate_rate_limited" };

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

const EPOCH_PROOF_KEYS = ["groupId", "epoch", "creatorId", "creatorGeneration", "commitment", "signature"] as const;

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

function decodeEpochProof(raw: unknown, path: Path = []): ValidationResult<EpochProof, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, EPOCH_PROOF_KEYS, path);
  if (!keys.ok) return keys;
  const groupId = id(raw.groupId, [...path, "groupId"]);
  if (!groupId.ok) return groupId;
  const epoch = int(raw.epoch, [...path, "epoch"]);
  if (!epoch.ok) return epoch;
  if (epoch.value < 1) return fail([...path, "epoch"]);
  const creatorId = id(raw.creatorId, [...path, "creatorId"]);
  if (!creatorId.ok) return creatorId;
  const creatorGeneration = int(raw.creatorGeneration, [...path, "creatorGeneration"]);
  if (!creatorGeneration.ok) return creatorGeneration;
  if (creatorGeneration.value < 1) return fail([...path, "creatorGeneration"]);
  const commitment = pgBytea(raw.commitment, [...path, "commitment"]);
  if (!commitment.ok) return commitment;
  const signature = pgBytea(raw.signature, [...path, "signature"]);
  if (!signature.ok) return signature;
  const commitmentBytes = fromPgBytea(commitment.value);
  if (commitmentBytes.length !== 32) return fail([...path, "commitment"]);
  const signatureBytes = fromPgBytea(signature.value);
  if (signatureBytes.length !== 64) return fail([...path, "signature"]);
  return ok({
    groupId: groupId.value,
    epoch: epoch.value,
    creatorId: creatorId.value,
    creatorGeneration: creatorGeneration.value,
    commitment: commitmentBytes,
    signature: signatureBytes,
  });
}

function decodeEpochProofs(raw: unknown): ValidationResult<EpochProof[], WireIssue> {
  return arrayOf(raw, [], decodeEpochProof);
}

// Current epoch per group as of the last syncKeyrings run; the source of
// truth for currentEpochKey and releaseReshare between syncs.
const currentEpochs = new Map<string, number>();

// A group this device created after a sync's read started is missing from
// that read; the stamp keeps the sync from forgetting it.
let keyringClock = 0;
const localEpochStamps = new Map<string, number>();

// A rejected key remains on disk but cannot be used again in this auth generation.
const epochKeyCache = new Map<string, { generation: number; key: CryptoKey | null }>();

function cachedEpochKey(id: string, auth: number): CryptoKey | null | undefined {
  const cached = epochKeyCache.get(id);
  return cached?.generation === auth ? cached.key : undefined;
}

async function recordEpochKey(id: string, auth: number, raw: Uint8Array | null): Promise<CryptoKey | null> {
  if (getAuthGeneration() !== auth || cachedEpochKey(id, auth) === null) return null;
  const key = raw === null ? null : await importAeadKey(raw);
  if (getAuthGeneration() !== auth || cachedEpochKey(id, auth) === null) return null;
  epochKeyCache.set(id, { generation: auth, key });
  return key;
}

function epochsThrough(epoch: number): number[] {
  return Array.from({ length: epoch }, (_, index) => index + 1);
}

async function registerGeneration(userId: string): Promise<UnlockedAccount | null> {
  const auth = getAuthGeneration();
  const [identity, encryption] = await Promise.all([
    generateIdentityKeyPair(),
    generateEncryptionKeyPair(),
  ]);
  if (getAuthGeneration() !== auth) return null;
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

const durableStorageRequests = new Set<string>();

function requestDurableStorage(userId: string): void {
  if (Capacitor.isNativePlatform() || typeof navigator.storage?.persist !== "function"
      || durableStorageRequests.has(userId)) return;
  durableStorageRequests.add(userId);
  void navigator.storage.persist().catch(() => false).then((persisted) => {
    if (!persisted && useKeyStore.getState().userId === userId) useKeyStore.getState().setDurableStorageDenied(true);
  });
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
  await completePendingDeviceHandover(userId, auth);
  if (getAuthGeneration() !== auth) return;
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
    requestDurableStorage(userId);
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

export async function recoveryAccountUserId(): Promise<string> {
  const auth = getAuthGeneration();
  const userId = await sessionUserId();
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  return userId;
}

export function assertRecoveryAccount({ userId, auth }: { userId: string; auth: number }): void {
  if (getAuthGeneration() !== auth || useKeyStore.getState().userId !== userId) {
    throw new LedgerError("unauthenticated");
  }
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

async function verifyProof(input: {
  proof: EpochProof | undefined;
  raw: Uint8Array;
  creatorRows: readonly DirectoryKeyRow[];
  auth: number;
}): Promise<boolean> {
  const { proof, raw, creatorRows, auth } = input;
  if (getAuthGeneration() !== auth) return false;
  if (!proof) return true;
  const row = creatorRows.find(
    (candidate) => candidate.userId === proof.creatorId && candidate.generation === proof.creatorGeneration,
  );
  if (!row) return false;
  const identityPublicRaw = fromPgBytea(row.identityPublicKey);
  if (identityPublicRaw.length !== 32) return false;
  const pinned = await getVerificationPin(proof.creatorId, proof.creatorGeneration);
  if (pinned && !equalBytes(pinned.identityPublicRaw, identityPublicRaw)) return false;
  const verified = await verifyEpochProof({ proof, raw, identityPublicRaw });
  if (getAuthGeneration() !== auth) return false;
  if (verified && !pinned) {
    await setVerificationPin({ userId: proof.creatorId, generation: proof.creatorGeneration, identityPublicRaw });
  }
  return verified && getAuthGeneration() === auth;
}

async function readGroupProofs(groupId: string): Promise<EpochProof[] | null> {
  const proofs = await rpc("get_group_keyring_proofs", { p_group_id: groupId }, decodeEpochProofs);
  return proofs.every((proof) => proof.groupId === groupId) ? proofs : null;
}

export async function startWithoutBackup(): Promise<void> {
  const auth = getAuthGeneration();
  const { userId, account, status, setStatus } = useKeyStore.getState();
  if (!userId) throw new LedgerError("unauthenticated");
  if (status !== "needs_unlock") throw new LedgerError("invalid_operation");
  setStatus("unlocking");
  try {
    const restored = account ?? await registerGeneration(userId);
    if (restored) await finishAccountUnlock(restored, auth);
  } catch (error) {
    if (getAuthGeneration() === auth && useKeyStore.getState().userId === userId) {
      setStatus("needs_unlock");
    }
    throw error;
  }
}

export async function validateActiveAccountBundle(input: { userId: string; bundle: Uint8Array; auth: number }): Promise<UnlockedAccount> {
  assertRecoveryAccount(input);
  const [account, rows] = await Promise.all([validateAccountBundle(input.bundle), fetchDirectoryRows([input.userId])]);
  assertRecoveryAccount(input);
  const active = rows.find((row) => row.userId === input.userId && row.supersededAt === null);
  if (account.userId !== input.userId || !isActiveKey(active, account)) throw new LedgerError("stale_account_key");
  return account;
}

function isActiveKey(row: DirectoryKeyRow | undefined, key: Omit<TrustedKey, "userId">): boolean {
  return row?.generation === key.generation
    && equalBytes(key.identityPublicRaw, fromPgBytea(row.identityPublicKey))
    && equalBytes(key.encryptionPublicRaw, fromPgBytea(row.encryptionPublicKey));
}

async function activeDirectoryRow(userId: string): Promise<DirectoryKeyRow | undefined> {
  const rows = await fetchDirectoryRows([userId]);
  return rows.find((row) => row.userId === userId && row.supersededAt === null);
}

export type DeviceHandoverRequest = Omit<TrustedKey, "userId"> & { expectedGeneration: number; endorsement: Uint8Array };

/**
 * Seals the endorsed successor for disconnecting `deviceId` before any request leaves, so a rotation
 * the server committed stays adoptable after a crash; one staged for the same device is reused.
 */
export async function stageDeviceHandover(input: { userId: string; deviceId: string; auth: number }): Promise<DeviceHandoverRequest> {
  const { userId, deviceId } = input;
  const { account, status } = useKeyStore.getState();
  assertRecoveryAccount(input);
  if (account?.userId !== userId || status !== "ready") throw new LedgerError("account_locked");
  let staged = await loadPendingDeviceHandover(userId);
  assertRecoveryAccount(input);
  if (staged && staged.deviceId !== deviceId) throw new LedgerError("device_disconnect_pending");
  if (!staged) {
    if (!isActiveKey(await activeDirectoryRow(userId), account)) throw new LedgerError("stale_account_key");
    assertRecoveryAccount(input);
    await syncKeyrings();
    const [identity, encryption] = await Promise.all([generateIdentityKeyPair(), generateEncryptionKeyPair()]);
    const successorBundle = accountBundleBytes(userId, account.generation + 1, identity.privatePkcs8, encryption.privatePkcs8);
    const checked = await validateAccountBundle(successorBundle);
    const keysMatch = equalBytes(checked.identityPublicRaw, identity.publicRaw) && equalBytes(checked.encryptionPublicRaw, encryption.publicRaw);
    if (!keysMatch) throw new LedgerError("unknown");
    assertRecoveryAccount(input);
    staged = { userId, deviceId, expectedGeneration: account.generation, successorBundle };
    await savePendingDeviceHandover(staged);
  }
  if (staged.expectedGeneration !== account.generation) throw new LedgerError("stale_account_key");
  const successor = await validateAccountBundle(staged.successorBundle);
  const { generation, identityPublicRaw, encryptionPublicRaw } = successor;
  const endorsement = await sign(account.signingKey, endorsementMessage(userId, generation, identityPublicRaw, encryptionPublicRaw));
  assertRecoveryAccount(input);
  return { generation, identityPublicRaw, encryptionPublicRaw, expectedGeneration: staged.expectedGeneration, endorsement };
}

/**
 * Adopts a staged successor only once the directory shows exactly it as active, never revoking again.
 * While the expected generation is still active the revocation may yet land, so the record stays; any
 * other active key drops it. It is cleared only after every held epoch is wrapped to the successor.
 */
export async function completePendingDeviceHandover(userId: string, auth: number): Promise<void> {
  const scope = { userId, auth };
  const staged = await loadPendingDeviceHandover(userId);
  if (!staged) return;
  assertRecoveryAccount(scope);
  const [successor, active] = await Promise.all([validateAccountBundle(staged.successorBundle), activeDirectoryRow(userId)]);
  assertRecoveryAccount(scope);
  if (active?.generation === staged.expectedGeneration) return;
  if (!isActiveKey(active, successor)) {
    await clearPendingDeviceHandover(userId);
    return;
  }
  await adoptSuccessor(staged, scope);
}

async function adoptSuccessor(staged: PendingDeviceHandover, scope: { userId: string; auth: number }): Promise<void> {
  const { userId } = scope;
  await saveAccountBundle({ userId, generation: staged.expectedGeneration + 1, bundle: staged.successorBundle });
  assertRecoveryAccount(scope);
  const adopted = await loadAccount(userId);
  if (!adopted || adopted.generation !== staged.expectedGeneration + 1) throw new LedgerError("account_locked");
  const { groups } = await rpc("get_my_keyring_state", {}, decodeMyKeyringState);
  for (const { groupId } of groups) {
    const epochs = await listEpochs(groupId);
    assertRecoveryAccount(scope);
    if (epochs.length === 0) continue;
    const wraps = await wrapEpochsFor({ groupId, recipient: adopted, epochs });
    await rpcVoid("upload_self_wraps", { p_group_id: groupId, p_wraps: wraps });
    assertRecoveryAccount(scope);
  }
  useKeyStore.getState().setAccount(adopted);
  await syncKeyrings();
  assertRecoveryAccount(scope);
  await clearPendingDeviceHandover(userId);
}

export async function restoreAccountBundle(input: { userId: string; bundle: Uint8Array; auth: number }): Promise<void> {
  assertRecoveryAccount(input);
  const { setStatus } = useKeyStore.getState();
  setStatus("unlocking");
  try {
    const account = await validateActiveAccountBundle(input);
    assertRecoveryAccount(input);
    await rpcVoid("register_device", { p_label: deviceLabel(navigator.userAgent) });
    assertRecoveryAccount(input);
    await saveAccountBundle({ userId: input.userId, generation: account.generation, bundle: input.bundle });
    await finishAccountUnlock(account, input.auth);
  } catch (error) {
    if (getAuthGeneration() === input.auth && useKeyStore.getState().userId === input.userId) {
      setStatus("needs_unlock");
    }
    throw error;
  }
}

async function finishAccountUnlock(account: UnlockedAccount, auth: number): Promise<void> {
  const scope = { userId: account.userId, auth };
  assertRecoveryAccount(scope);
  useKeyStore.getState().setAccount(account);
  await syncKeyrings();
  assertRecoveryAccount(scope);
  useKeyStore.getState().setStatus("ready");
  requestDurableStorage(account.userId);
}

let publishedReshareClock = 0;

export async function syncKeyrings(): Promise<void> {
  const account = useKeyStore.getState().account;
  if (!account) return;
  const auth = getAuthGeneration();
  const startedAt = ++keyringClock;
  const state = await rpc("get_my_keyring_state", {}, decodeMyKeyringState);
  if (getAuthGeneration() !== auth) return;
  const proofs = state.groups.length === 0 && state.wraps.length === 0
    ? []
    : await rpc("get_my_keyring_proofs", {}, decodeEpochProofs);
  if (getAuthGeneration() !== auth) return;
  const creatorRows = await fetchDirectoryRows([...new Set(proofs.map((proof) => proof.creatorId))]);
  if (getAuthGeneration() !== auth) return;
  const proofsByEpoch = new Map(proofs.map((proof) => [`${proof.groupId}:${proof.epoch}`, proof]));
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
  useKeyStore.getState().setGroupEpochs(Object.fromEntries(currentEpochs));
  const verifiedWraps = new Set<string>();
  for (const wrap of state.wraps) {
    if (getAuthGeneration() !== auth) return;
    const id = `${wrap.groupId}:${wrap.epoch}`;
    if (cachedEpochKey(id, auth) === null) continue;
    try {
      const raw = await hpkeOpen({
        recipientKey: account.decryptionKey,
        recipientPublicRaw: account.encryptionPublicRaw,
        info: utf8(KEYRING_WRAP_INFO),
        aad: keyringWrapAad(wrap.groupId, wrap.epoch, account.userId, account.generation),
        sealed: fromPgBytea(wrap.sealed),
      });
      if (!await verifyProof({ proof: proofsByEpoch.get(id), raw, creatorRows, auth })) continue;
      if (getAuthGeneration() !== auth) return;
      if (cachedEpochKey(id, auth) === null) continue;
      await saveEpochKey({ groupId: wrap.groupId, epoch: wrap.epoch, raw });
      if (await recordEpochKey(id, auth, raw)) verifiedWraps.add(id);
    } catch {
      // A wrap sealed for another generation or tampered en route is unusable; the group stays locked.
    }
  }
  if (getAuthGeneration() !== auth) return;
  const lockedGroupIds: string[] = [];
  for (const group of freshGroups) {
    if (getAuthGeneration() !== auth) return;
    const epoch = group.currentEpoch;
    const id = `${group.groupId}:${epoch}`;
    if (verifiedWraps.has(id) && cachedEpochKey(id, auth)) continue;
    if (cachedEpochKey(id, auth) !== null) {
      const raw = await loadEpochKeyBytes({ groupId: group.groupId, epoch });
      if (raw && await verifyProof({ proof: proofsByEpoch.get(id), raw, creatorRows, auth })) {
        if (await recordEpochKey(id, auth, raw)) continue;
      } else if (raw) {
        await recordEpochKey(id, auth, null);
      }
    }
    lockedGroupIds.push(group.groupId);
  }
  const rotationRequiredGroupIds = freshGroups
    .filter((group) => group.rotationRequiredAt !== null)
    .map((group) => group.groupId);
  if (getAuthGeneration() !== auth) return;
  const store = useKeyStore.getState();
  store.setLockedGroupIds(lockedGroupIds);
  store.setRotationRequiredGroupIds(rotationRequiredGroupIds);
  for (const groupId of Object.keys(store.rotationBlockers)) {
    if (!rotationRequiredGroupIds.includes(groupId)) store.setRotationBlocker(groupId, null);
  }
  if (startedAt < publishedReshareClock) return;
  publishedReshareClock = startedAt;
  resetReshareMemory(auth);
  const pendingReshares: Record<string, { userId: string; generation: number }[]> = {};
  for (const entry of state.pending) {
    (pendingReshares[entry.groupId] ??= []).push({
      userId: entry.userId,
      generation: entry.generation,
    });
    rememberReshareApproval(entry);
  }
  useKeyStore.getState().setPendingReshares(pendingReshares);
  reconcileReshareActions(new Set(state.pending.map((entry) => reshareKey(entry))));
}

type KeyringFlight = { auth: number; queued: boolean; run: Promise<void> };

let keyringFlight: KeyringFlight | null = null;

/**
 * Runs one keyring sync for a burst of `keyring` broadcasts: at most one sync
 * in flight and one more for whatever arrived during it, never one per event.
 * Resolves once no request is left waiting. A flight belongs to one auth
 * generation; a request after an account change starts a new one.
 */
export function requestKeyringSync(): Promise<void> {
  const auth = getAuthGeneration();
  if (keyringFlight?.auth === auth) {
    keyringFlight.queued = true;
    return keyringFlight.run;
  }
  const flight: KeyringFlight = { auth, queued: true, run: Promise.resolve() };
  keyringFlight = flight;
  flight.run = drainKeyringSyncs(flight);
  return flight.run;
}

async function drainKeyringSyncs(flight: KeyringFlight): Promise<void> {
  while (flight.queued && keyringFlight === flight) {
    flight.queued = false;
    await syncKeyrings().catch((error: unknown) => {
      console.error("[keyring] a sync after a keyring broadcast failed:", error);
    });
  }
  if (keyringFlight === flight) keyringFlight = null;
}

export async function currentEpochKey(groupId: string): Promise<{ epoch: number; key: CryptoKey }> {
  const epoch = currentEpochs.get(groupId);
  if (epoch === undefined) throw new LedgerError("group_locked");
  const key = await epochKey(groupId, epoch);
  if (!key) throw new LedgerError("group_locked");
  return { epoch, key };
}

export async function epochKey(groupId: string, epoch: number): Promise<CryptoKey | null> {
  const auth = getAuthGeneration();
  const id = `${groupId}:${epoch}`;
  const cached = cachedEpochKey(id, auth);
  if (cached !== undefined) return cached;
  const raw = await loadEpochKeyBytes({ groupId, epoch });
  if (!raw || getAuthGeneration() !== auth) return null;
  const proofs = await readGroupProofs(groupId);
  if (proofs === null) return recordEpochKey(id, auth, null);
  if (getAuthGeneration() !== auth) return null;
  const proof = proofs.find((candidate) => candidate.epoch === epoch);
  const creatorRows = proof ? await fetchDirectoryRows([proof.creatorId]) : [];
  const verified = await verifyProof({ proof, raw, creatorRows, auth });
  return recordEpochKey(id, auth, verified ? raw : null);
}

// The directory hides people who share no group with the caller, so the
// active key a handle lookup returned is the only way to wrap for a new
// contact. Kept per auth generation; the server stays the source of the key.
const contactKeys = new Map<string, { auth: number; row: DirectoryKeyRow }>();

/** `auth` is the generation captured before the lookup that returned `key` started. */
export function rememberContactKey(userId: string, key: ActiveAccountKey | null, auth: number): void {
  if (key === null || getAuthGeneration() !== auth) return;
  contactKeys.set(userId, {
    auth,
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
  return identityViews({ unique, serverRows: await fetchDirectoryRows(unique), auth, purpose: "wrap" });
}

function trustedKeyOf(row: DirectoryKeyRow): TrustedKey {
  return {
    userId: row.userId,
    generation: row.generation,
    identityPublicRaw: fromPgBytea(row.identityPublicKey),
    encryptionPublicRaw: fromPgBytea(row.encryptionPublicKey),
  };
}

async function endorsedRow(
  rows: readonly DirectoryKeyRow[],
  pin: PinRecord,
): Promise<DirectoryKeyRow | null> {
  let trusted = rows.find(
    (row) => row.generation === pin.generation && equalBytes(fromPgBytea(row.identityPublicKey), pin.identityPublicRaw),
  );
  while (trusted) {
    const generation = trusted.generation + 1;
    const next = rows.find((row) => row.generation === generation);
    if (!next || next.endorsement === null) break;
    const key = trustedKeyOf(next);
    const valid = await verifySignature(
      fromPgBytea(trusted.identityPublicKey),
      endorsementMessage(key.userId, key.generation, key.identityPublicRaw, key.encryptionPublicRaw),
      fromPgBytea(next.endorsement),
    );
    if (!valid) break;
    trusted = next;
  }
  return trusted ?? null;
}

async function resolveIdentity(input: {
  active: DirectoryKeyRow;
  rows: DirectoryKeyRow[];
  auth: number;
  policy: "tofu" | "endorsement";
}): Promise<{ trusted: TrustedKey | null; hadPin: boolean }> {
  const { active, rows, auth, policy } = input;
  while (getAuthGeneration() === auth) {
    const pin = await getPin(active.userId);
    const row = pin ? await endorsedRow(rows, pin) : policy === "tofu" ? active : null;
    if (getAuthGeneration() !== auth) break;
    if (!row) return { trusted: null, hadPin: pin !== null };
    const trusted = trustedKeyOf(row);
    if (pin?.generation === trusted.generation) return { trusted, hadPin: true };
    if (await advancePin(trusted) !== "refused") return { trusted, hadPin: pin !== null };
  }
  return { trusted: null, hadPin: false };
}

async function identityViews({ unique, serverRows, auth, purpose }: {
  unique: readonly string[];
  serverRows: readonly DirectoryKeyRow[];
  auth: number;
  purpose: "wrap" | "compare" | "refresh";
}): Promise<Map<string, IdentityView>> {
  const views = new Map<string, IdentityView>();
  const changed: Record<string, ChangedIdentity> = {};
  const cleared = new Set<string>();
  const pendingUsers = new Set(Object.values(useKeyStore.getState().pendingReshares).flatMap(
    (entries) => entries.map((entry) => entry.userId),
  ));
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
    const userRows = rowsByUser.get(userId) ?? [];
    const active = userRows.find((row) => row.supersededAt === null);
    if (!active) continue;
    const pending = pendingUsers.has(userId);
    const { trusted, hadPin } = await resolveIdentity({
      active,
      rows: userRows,
      auth,
      policy: purpose === "refresh" || (purpose === "compare" && pending) ? "endorsement" : "tofu",
    });
    if (getAuthGeneration() !== auth) break;
    const untrustedActive = hadPin && (trusted === null || active.generation > trusted.generation);
    views.set(userId, {
      trusted,
      newerUntrusted: untrustedActive ? { generation: active.generation } : null,
    });
    if (untrustedActive) changed[userId] = { generation: active.generation, endorsed: false };
    else if (useKeyStore.getState().changedIdentities[userId] !== undefined) cleared.add(userId);
  }
  if (getAuthGeneration() === auth && (Object.keys(changed).length > 0 || cleared.size > 0)) {
    const store = useKeyStore.getState();
    const next = Object.entries({ ...store.changedIdentities, ...changed });
    store.setChangedIdentities(Object.fromEntries(next.filter(([userId]) => !cleared.has(userId))));
  }
  return views;
}

export async function refreshKeyringIdentities(userIds: string[]): Promise<Map<string, IdentityView>> {
  const auth = getAuthGeneration();
  resetReshareMemory(auth);
  const self = useKeyStore.getState().account?.userId;
  const others = [...new Set(userIds.filter((userId) => userId !== self))];
  if (others.length === 0) return new Map();
  const rows = await fetchDirectoryRows(others);
  if (getAuthGeneration() !== auth) return new Map();
  for (const userId of others) refreshedIdentities.delete(userId);
  for (const row of rows) {
    if (row.supersededAt === null) refreshedIdentities.set(row.userId, row);
  }
  for (const [groupId, pending] of Object.entries(useKeyStore.getState().pendingReshares)) {
    for (const entry of pending) rememberReshareApproval({ groupId, ...entry });
  }
  return identityViews({ unique: others, serverRows: rows, auth, purpose: "refresh" });
}

export type SecurityCodeComparison = {
  code: string;
  changed: boolean;
  identity: Uint8Array;
  generation: number;
};

export async function contactSecurityCode(userId: string): Promise<SecurityCodeComparison> {
  const auth = getAuthGeneration();
  const account = await unlockedAccount();
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  const rows = await fetchDirectoryRows([userId]);
  const active = rows.find((row) => row.userId === userId && row.supersededAt === null);
  const view = (await identityViews({ unique: [userId], serverRows: rows, auth, purpose: "compare" })).get(userId);
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  if (!active || !view) throw new LedgerError("recipient_has_no_keys");
  const identity = fromPgBytea(active.identityPublicKey);
  const code = await safetyCode({
    userA: account.userId,
    identityA: account.identityPublicRaw,
    encryptionA: account.encryptionPublicRaw,
    userB: userId,
    identityB: identity,
    encryptionB: fromPgBytea(active.encryptionPublicKey),
  });
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  const changed = view.newerUntrusted !== null;
  return { code, changed, identity, generation: active.generation };
}

// A done release survives the reconciliation that first confirms its absence and clears on the next one.
const absentDone = new Set<string>();
const approvedIdentities = new Map<string, Uint8Array>();
const refreshedIdentities = new Map<string, DirectoryKeyRow>();
const releaseOwners = new Map<string, symbol>();
let reshareAuth: number | undefined;

function resetReshareMemory(auth: number): void {
  if (reshareAuth === auth) return;
  reshareAuth = auth;
  absentDone.clear();
  approvedIdentities.clear();
  refreshedIdentities.clear();
  for (const key of releaseOwners.keys()) useKeyStore.getState().clearReshareAction(key);
  releaseOwners.clear();
}

function rememberReshareApproval(input: ReshareTarget): void {
  const row = refreshedIdentities.get(input.userId);
  if (row?.generation !== input.generation) return;
  const key = reshareKey(input);
  // Another surface's refresh must not replace the bytes already offered for this request.
  if (!approvedIdentities.has(key)) approvedIdentities.set(key, fromPgBytea(row.identityPublicKey));
}

export function approvedIdentityOf(key: string): Uint8Array | null {
  resetReshareMemory(getAuthGeneration());
  return approvedIdentities.get(key) ?? null;
}

function reconcileReshareActions(pendingKeys: ReadonlySet<string>): void {
  const { reshareActions, clearReshareAction } = useKeyStore.getState();
  for (const key of approvedIdentities.keys()) {
    if (!pendingKeys.has(key) && reshareActions[key] !== "busy") approvedIdentities.delete(key);
  }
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

type ReleaseInput = ReshareTarget & { approvedIdentity: Uint8Array | null };
type ReleaseOutcome = "released" | "obsolete" | "stale" | "failed" | "refused";

export async function releaseReshare(input: ReleaseInput): Promise<void> {
  const auth = getAuthGeneration();
  resetReshareMemory(auth);
  const key = reshareKey(input);
  const current = useKeyStore.getState().reshareActions[key];
  if (current === "busy" || current === "done") return;
  const owner = Symbol(key);
  releaseOwners.set(key, owner);
  useKeyStore.getState().setReshareAction(key, "busy");
  const outcome = await fulfillReshare(input, auth).catch((error: unknown): ReleaseOutcome => {
    if (getAuthGeneration() !== auth) return "stale";
    console.error("[keyring] releasing a reshare failed:", error);
    return "failed";
  });
  const currentAuth = getAuthGeneration();
  if (currentAuth !== auth) {
    resetReshareMemory(currentAuth);
    return;
  }
  if (outcome === "released") settleRelease(key, owner, "done");
  else if (outcome === "failed" || outcome === "refused") settleRelease(key, owner, "error");
  else settleRelease(key, owner, null);
  if (outcome === "released" || outcome === "obsolete") await requestKeyringSync();
}

async function fulfillReshare(input: ReleaseInput, auth: number): Promise<ReleaseOutcome> {
  const currentEpoch = currentEpochs.get(input.groupId);
  if (currentEpoch === undefined) throw new LedgerError("group_locked");
  const rows = await fetchDirectoryRows([input.userId]);
  if (getAuthGeneration() !== auth) return "stale";
  const pin = await getPin(input.userId);
  if (getAuthGeneration() !== auth) return "stale";
  if (pin && input.generation < pin.generation) return "obsolete";
  const active = rows.find((row) => row.userId === input.userId && row.supersededAt === null);
  const trusted = pin && active ? await endorsedRow(rows.filter((row) => row.userId === input.userId), pin) : null;
  if (getAuthGeneration() !== auth) return "stale";
  let recipient: TrustedKey;
  if (trusted?.generation === input.generation) {
    recipient = trustedKeyOf(trusted);
  } else {
    if (!active || active.generation > input.generation) return "obsolete";
    if (active.generation !== input.generation || !input.approvedIdentity) return "refused";
    recipient = trustedKeyOf(active);
    if (
      (pin?.generation === input.generation && !equalBytes(pin.identityPublicRaw, recipient.identityPublicRaw)) ||
      !equalBytes(input.approvedIdentity, recipient.identityPublicRaw)
    ) {
      return "refused";
    }
  }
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
  const advance = await advancePin(recipient);
  if (getAuthGeneration() !== auth) return "stale";
  if (advance === "refused") {
    console.error("[keyring] pin changed while releasing a reshare");
    return "refused";
  }
  return "released";
}

function settleRelease(key: string, owner: symbol, next: "done" | "error" | null): void {
  if (releaseOwners.get(key) !== owner) return;
  releaseOwners.delete(key);
  const store = useKeyStore.getState();
  if (next === null) store.clearReshareAction(key);
  else store.setReshareAction(key, next);
}

async function storedEpochsForUse(groupId: string, epochs: number[]): Promise<KeyringEpochKey[]> {
  const auth = getAuthGeneration();
  let evidence: { proofs: EpochProof[] | null; creatorRows: DirectoryKeyRow[] } | undefined;
  const stored: KeyringEpochKey[] = [];
  for (const epoch of epochs) {
    const id = `${groupId}:${epoch}`;
    const raw = await loadEpochKeyBytes({ groupId, epoch });
    const cached = cachedEpochKey(id, auth);
    if (!raw || cached === null || getAuthGeneration() !== auth) throw new LedgerError("group_locked");
    if (cached === undefined) {
      if (!evidence) {
        const proofs = await readGroupProofs(groupId);
        const creatorRows = proofs ? await fetchDirectoryRows([...new Set(proofs.map((proof) => proof.creatorId))]) : [];
        evidence = { proofs, creatorRows };
      }
      const { proofs, creatorRows } = evidence;
      const proof = proofs?.find((candidate) => candidate.epoch === epoch);
      const verified = proofs !== null && await verifyProof({ proof, raw, creatorRows, auth });
      if (!await recordEpochKey(id, auth, verified ? raw : null)) throw new LedgerError("group_locked");
    }
    stored.push({ epoch, key: raw });
  }
  return stored;
}

export async function wrapEpochsFor(input: {
  groupId: string;
  recipient: TrustedKey;
  epochs: number[];
}): Promise<WrapInput[]> {
  return sealEpochWraps(input.groupId, input.recipient, await storedEpochsForUse(input.groupId, input.epochs));
}

async function sealEpochWraps(
  groupId: string,
  recipient: Pick<TrustedKey, "userId" | "generation" | "encryptionPublicRaw">,
  epochs: KeyringEpochKey[],
): Promise<WrapInput[]> {
  const wraps: WrapInput[] = [];
  for (const { epoch, key } of epochs) {
    const sealed = await hpkeSeal({
      recipientPublicRaw: recipient.encryptionPublicRaw,
      info: utf8(KEYRING_WRAP_INFO),
      aad: keyringWrapAad(groupId, epoch, recipient.userId, recipient.generation),
      plaintext: key,
    });
    wraps.push({
      epoch,
      recipientId: recipient.userId,
      recipientGeneration: recipient.generation,
      sealed: toPgBytea(sealed),
    });
  }
  return wraps;
}

class MemberKeyError extends LedgerError {
  readonly memberId: string;

  constructor(code: "identity_changed" | "recipient_has_no_keys", memberId: string) {
    super(code);
    this.memberId = memberId;
  }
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
    if (!view) throw new MemberKeyError("recipient_has_no_keys", memberId);
    if (view.trusted === null) throw new MemberKeyError("identity_changed", memberId);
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

export type PendingGroupKeyring = {
  groupId: string;
  wraps: WrapInput[];
  proof: EpochProof;
  commit: () => Promise<void>;
};

/**
 * Mints the epoch-1 key for a group this device is about to create and wraps
 * it for every member (the creator included). `commit` stores the key locally
 * and must run only after the server accepted the group with these wraps.
 */
export async function newGroupKeyring(input: {
  groupId: string;
  memberIds: string[];
}): Promise<PendingGroupKeyring> {
  const auth = getAuthGeneration();
  const account = await unlockedAccount();
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  const raw = generateSymmetricKeyBytes();
  const memberIds = [...new Set([account.userId, ...input.memberIds])];
  const wraps = await keyringWrapsForMembers({ groupId: input.groupId, epoch: 1, raw, memberIds });
  const proof = await makeEpochProof({
    groupId: input.groupId,
    epoch: 1,
    creatorId: account.userId,
    creatorGeneration: account.generation,
    raw,
    signingKey: account.signingKey,
  });
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  return {
    groupId: input.groupId,
    wraps,
    proof,
    commit: () => commitEpoch({ groupId: input.groupId, epoch: 1, raw, auth }),
  };
}

async function commitEpoch(input: { groupId: string; epoch: number; raw: Uint8Array; auth: number }): Promise<void> {
  if (getAuthGeneration() !== input.auth) return;
  await saveEpochKey({ groupId: input.groupId, epoch: input.epoch, raw: input.raw });
  if (getAuthGeneration() !== input.auth) return;
  currentEpochs.set(input.groupId, input.epoch);
  localEpochStamps.set(input.groupId, ++keyringClock);
  useKeyStore.getState().setGroupEpochs({ [input.groupId]: input.epoch, ...useKeyStore.getState().groupEpochs });
}

function clearRotationFlag(groupId: string): void {
  const store = useKeyStore.getState();
  store.setRotationBlocker(groupId, null);
  store.setRotationRequiredGroupIds(store.rotationRequiredGroupIds.filter((flagged) => flagged !== groupId));
}

export function rotationBlockerOf(error: unknown): RotationBlocker | null {
  if (!(error instanceof LedgerError)) return null;
  if (error.code === "rotate_rate_limited") return { code: error.code };
  if (error.code !== "identity_changed" && error.code !== "recipient_has_no_keys") return null;
  return { code: error.code, memberId: error instanceof MemberKeyError ? error.memberId : null };
}

const rotations = new Map<string, Promise<boolean>>();

/**
 * Mints the next epoch for a group a departure flagged and wraps it for every
 * member still in it. Resolves true when this device rotated. Otherwise the
 * local keyring is brought up to the server's epoch where this account can
 * read it; an invited account cannot rotate and waits for a member. A refusal
 * the group screen can explain is kept as the group's blocker while the group
 * stays flagged, and still rejects so a waiting write fails with it.
 */
export function rotateGroupIfRequired(groupId: string): Promise<boolean> {
  const auth = getAuthGeneration();
  const key = `${auth}:${groupId}`;
  const running = rotations.get(key);
  if (running) return running;
  const rotation = rotateGroupOnce(groupId, auth)
    .catch((error: unknown) => {
      const blocker = rotationBlockerOf(error);
      const store = useKeyStore.getState();
      if (blocker && getAuthGeneration() === auth && store.rotationRequiredGroupIds.includes(groupId)) {
        store.setRotationBlocker(groupId, blocker);
      }
      throw error;
    })
    .finally(() => rotations.delete(key));
  rotations.set(key, rotation);
  return rotation;
}

async function rotateGroupOnce(groupId: string, auth: number): Promise<boolean> {
  const account = await unlockedAccount();
  if (getAuthGeneration() !== auth) return false;
  try {
    return await rotateFromGroupState({ groupId, account, auth });
  } catch (error) {
    // Someone joined or was invited between the state read and the rotation.
    if (!(error instanceof LedgerError) || error.code !== "incomplete_wraps") throw error;
    return rotateFromGroupState({ groupId, account, auth });
  }
}

async function rotateFromGroupState(input: {
  groupId: string;
  account: UnlockedAccount;
  auth: number;
}): Promise<boolean> {
  const { groupId, account, auth } = input;
  const state = await rpc("get_group_keyring_state", { p_group_id: groupId }, decodeGroupKeyringState);
  if (getAuthGeneration() !== auth || state.currentEpoch === null) return false;
  if (state.rotationRequiredAt === null) {
    clearRotationFlag(groupId);
    if (currentEpochs.get(groupId) !== state.currentEpoch) await syncKeyrings();
    return false;
  }
  const isAccepted = state.members.some((member) => member.userId === account.userId && member.status === "accepted");
  if (!isAccepted) return false;
  const epoch = state.currentEpoch + 1;
  const raw = generateSymmetricKeyBytes();
  const memberIds = state.members.map((member) => member.userId);
  const wraps = await keyringWrapsForMembers({ groupId, epoch, raw, memberIds });
  const proof = await makeEpochProof({
    groupId,
    epoch,
    creatorId: account.userId,
    creatorGeneration: account.generation,
    raw,
    signingKey: account.signingKey,
  });
  if (getAuthGeneration() !== auth) return false;
  try {
    await rpcVoid("rotate_group_epoch", {
      p_group_id: groupId,
      p_expected_epoch: state.currentEpoch,
      p_wraps: wraps,
      p_commitment: toPgBytea(proof.commitment),
      p_signature: toPgBytea(proof.signature),
      p_creator_generation: proof.creatorGeneration,
    });
  } catch (error) {
    if (!(error instanceof LedgerError) || error.code !== "stale_epoch") throw error;
    if (getAuthGeneration() !== auth) return false;
    useKeyStore.getState().setRotationBlocker(groupId, null);
    await syncKeyrings();
    return false;
  }
  await commitEpoch({ groupId, epoch, raw, auth });
  if (getAuthGeneration() !== auth) return true;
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
  const auth = getAuthGeneration();
  try {
    return await write();
  } catch (error) {
    if (getAuthGeneration() !== auth || !(error instanceof LedgerError)) throw error;
    if (error.code === "epoch_rotation_required") await rotateGroupIfRequired(groupId);
    else if (error.code === "stale_epoch") await syncKeyrings();
    else throw error;
    if (getAuthGeneration() !== auth) throw error;
    return write();
  }
}

/** Wraps every epoch this device holds for a group to the invitee's trusted key. */
export async function inviteeWraps(input: { groupId: string; inviteeId: string }): Promise<WrapInput[] | null> {
  const auth = getAuthGeneration();
  await unlockedAccount();
  if (!currentEpochs.has(input.groupId)) await syncKeyrings();
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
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
  const auth = getAuthGeneration();
  await unlockedAccount();
  await syncKeyrings();
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
  const currentEpoch = currentEpochs.get(groupId);
  if (currentEpoch === undefined) return null;
  const epochs = await storedEpochsForUse(groupId, epochsThrough(currentEpoch));
  if (getAuthGeneration() !== auth) throw new LedgerError("unauthenticated");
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
  isCurrent?: () => boolean;
}): Promise<void> {
  const auth = getAuthGeneration();
  const isCurrent = () => getAuthGeneration() === auth && input.isCurrent?.() !== false;
  const account = await unlockedAccount();
  if (!isCurrent()) return;
  const epochs = await openInviteKeyring(input.groupId, input.linkKey, input.sealed);
  if (!isCurrent()) return;
  if (epochs.length !== input.currentEpoch) throw new LedgerError("stale_epoch");
  const missing: KeyringEpochKey[] = [];
  for (const entry of epochs) {
    if (!(await loadEpochKeyBytes({ groupId: input.groupId, epoch: entry.epoch }))) missing.push(entry);
  }
  if (!isCurrent() || missing.length === 0) return;
  const proofs = await readGroupProofs(input.groupId);
  if (proofs === null || !isCurrent()) return;
  const creatorRows = await fetchDirectoryRows([...new Set(proofs.map((proof) => proof.creatorId))]);
  const admitted: KeyringEpochKey[] = [];
  for (const { epoch, key } of missing) {
    const id = `${input.groupId}:${epoch}`;
    if (cachedEpochKey(id, auth) === null) continue;
    const proof = proofs.find((candidate) => candidate.epoch === epoch && candidate.groupId === input.groupId);
    if (!await verifyProof({ proof, raw: key, creatorRows, auth })) continue;
    if (!isCurrent()) return;
    if (cachedEpochKey(id, auth) === null) continue;
    await saveEpochKey({ groupId: input.groupId, epoch, raw: key });
    admitted.push({ epoch, key });
  }
  if (!isCurrent() || admitted.length === 0) return;
  const wraps = await sealEpochWraps(input.groupId, account, admitted);
  if (!isCurrent()) return;
  await rpcVoid("upload_self_wraps", { p_group_id: input.groupId, p_wraps: wraps });
}

onAuthGenerationChange(() => {
  currentEpochs.clear();
  localEpochStamps.clear();
  keyringClock = 0;
  publishedReshareClock = 0;
  epochKeyCache.clear();
  contactKeys.clear();
  ensuring.clear();
  rotations.clear();
  keyringFlight = null;
  useKeyStore.getState().setGroupEpochs({});
});
