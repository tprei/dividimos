import { Capacitor } from "@capacitor/core";
import { equalBytes, fromPgBytea, toPgBytea } from "@/lib/e2ee/bytes";
import { deviceLabel } from "@/lib/e2ee/device-label";
import { generateEncryptionKeyPair } from "@/lib/e2ee/hpke";
import { generateIdentityKeyPair, sign } from "@/lib/e2ee/identity";
import { generateSymmetricKeyBytes } from "@/lib/e2ee/aead";
import {
  clearPendingDeviceHandover,
  exportAccountBundle,
  listEpochs,
  loadAccount,
  loadPendingDeviceHandover,
  markAccountSuperseded,
  validateAccountBundle,
  saveAccountBundle,
  savePendingDeviceHandover,
  type PendingDeviceHandover,
  type UnlockedAccount,
} from "@/lib/e2ee/keystore";
import { accountBundleBytes, endorsementMessage, parseAccountBundle } from "@/lib/e2ee/labels";
import { detectE2eeSupport } from "@/lib/e2ee/support";
import { useKeyStore } from "@/stores/key-store";
import { getAuthGeneration, getSupabase, rpc, rpcVoid } from "./client";
import { LedgerError, logSyncFailure } from "./errors";
import { keySession } from "./key-session";
import { fetchDirectoryRows, type TrustedKey } from "./key-directory";
import { decodeRegisteredKeys, type DirectoryKeyRow } from "./key-directory-wire";
import { decodeMyKeyringState } from "./keyring-wire";
import { syncKeyrings, wrapEpochsFor, type WrapInput } from "./keyring";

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
  const vendorDataSeed = generateSymmetricKeyBytes();
  await saveAccountBundle({
    userId,
    generation: registered.generation,
    bundle: accountBundleBytes(
      userId,
      registered.generation,
      identity.privatePkcs8,
      encryption.privatePkcs8,
      vendorDataSeed,
    ),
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

export function ensureAccountKeys(userId: string): Promise<void> {
  const runKey = `${getAuthGeneration()}:${userId}`;
  const inFlight = keySession.ensuring.get(runKey);
  if (inFlight) return inFlight;
  const run = ensureAccountKeysOnce(userId).finally(() => keySession.ensuring.delete(runKey));
  keySession.ensuring.set(runKey, run);
  return run;
}

async function ensureAccountKeysOnce(userId: string): Promise<void> {
  const auth = getAuthGeneration();
  const { data } = await getSupabase().auth.getSession();
  if (getAuthGeneration() !== auth) return;
  if (data.session?.user.id !== userId) return;
  const store = useKeyStore.getState();
  if (store.account !== null && store.account.userId !== userId) store.setAccount(null);
  store.setUserId(userId);
  const support = await detectE2eeSupport();
  if (getAuthGeneration() !== auth) return;
  if (!support.ok) {
    useKeyStore.getState().setSupportFailures(support.failures);
    useKeyStore.getState().setStatus("unsupported");
    return;
  }
  if (getAuthGeneration() !== auth) return;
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
export async function unlockedAccount(): Promise<UnlockedAccount> {
  const userId = await sessionUserId();
  const loaded = useKeyStore.getState().account;
  if (loaded?.userId === userId) return loaded;
  await ensureAccountKeys(userId);
  const account = useKeyStore.getState().account;
  if (account?.userId !== userId) throw new LedgerError("account_locked");
  return account;
}

export async function settleAccountKeys(): Promise<void> {
  const { account, status } = useKeyStore.getState();
  if (account !== null || status !== "unknown") return;
  await ensureAccountKeys(await sessionUserId()).catch((error: unknown) =>
    logSyncFailure("[keys] the account keys could not be loaded before a read:", error),
  );
}

export async function sessionUserId(): Promise<string> {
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
    const current = await exportAccountBundle(userId);
    if (current === null) throw new LedgerError("account_locked");
    const currentBundle = parseAccountBundle(current);
    if (currentBundle.userId !== userId || currentBundle.generation !== account.generation) {
      throw new LedgerError("stale_account_key");
    }
    const successorBundle = accountBundleBytes(
      userId,
      account.generation + 1,
      identity.privatePkcs8,
      encryption.privatePkcs8,
      currentBundle.vendorDataSeed,
    );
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

/** Drops the held account while a handover outcome is unproven, so no write uses a superseded generation. */
export function withholdAccount({ userId, auth }: { userId: string; auth: number }): void {
  const store = useKeyStore.getState();
  if (getAuthGeneration() !== auth || store.userId !== userId) return;
  store.setAccount(null);
  store.setStatus("unknown");
}

/**
 * The server refused the held generation as superseded. Its stored copy is marked before the session
 * withholds it, so a concurrent check cannot load and re-adopt it.
 */
export async function supersedeHeldAccount(account: UnlockedAccount, auth: number): Promise<void> {
  if (getAuthGeneration() !== auth) return;
  await markAccountSuperseded({ userId: account.userId, generation: account.generation });
  const store = useKeyStore.getState();
  if (store.userId !== account.userId || store.account?.generation !== account.generation) return;
  store.setAccount(null);
  store.setStatus("needs_unlock");
}

export async function uploadSelfWraps(account: UnlockedAccount, auth: number, groupId: string, wraps: WrapInput[]): Promise<void> {
  try {
    await rpcVoid("upload_self_wraps", { p_group_id: groupId, p_wraps: wraps });
  } catch (error) {
    if (error instanceof LedgerError && error.code === "stale_account_key") {
      await supersedeHeldAccount(account, auth);
    }
    throw error;
  }
}

/**
 * Adopts a staged successor only once the directory shows exactly it as active, never revoking again.
 * While the expected generation is still active the revocation may yet land, so the record stays; any
 * other active key drops it. It is cleared only after every held epoch is wrapped to the successor, and
 * any failure withholds the held account until a later attempt resolves the handover.
 */
export async function completePendingDeviceHandover(userId: string, auth: number): Promise<void> {
  const scope = { userId, auth };
  try {
    const staged = await loadPendingDeviceHandover(userId);
    if (!staged) return;
    assertRecoveryAccount(scope);
    const [successor, active] = await Promise.all([
      validateAccountBundle(staged.successorBundle),
      activeDirectoryRow(userId),
    ]);
    assertRecoveryAccount(scope);
    if (active?.generation === staged.expectedGeneration) return;
    if (!isActiveKey(active, successor)) {
      await clearPendingDeviceHandover(userId);
      return;
    }
    withholdAccount(scope);
    await adoptSuccessor(staged, scope);
  } catch (error) {
    withholdAccount(scope);
    throw error;
  }
}

async function adoptSuccessor(staged: PendingDeviceHandover, scope: { userId: string; auth: number }): Promise<void> {
  const { userId } = scope;
  await saveAccountBundle({ userId, generation: staged.expectedGeneration + 1, bundle: staged.successorBundle });
  assertRecoveryAccount(scope);
  const adopted = await loadAccount(userId);
  if (!adopted || adopted.generation !== staged.expectedGeneration + 1) throw new LedgerError("account_locked");
  const { groups } = await rpc("get_my_keyring_state", {}, decodeMyKeyringState);
  for (const { groupId } of groups) {
    const epochs = await listEpochs(userId, groupId);
    assertRecoveryAccount(scope);
    if (epochs.length === 0) continue;
    const wraps = await wrapEpochsFor({ groupId, recipient: adopted, epochs });
    await uploadSelfWraps(adopted, scope.auth, groupId, wraps);
    assertRecoveryAccount(scope);
  }
  useKeyStore.getState().setAccount(adopted);
  await syncKeyrings();
  assertRecoveryAccount(scope);
  await clearPendingDeviceHandover(userId);
  useKeyStore.getState().setStatus("ready");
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
