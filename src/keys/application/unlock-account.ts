import { Capacitor } from "@capacitor/core";
import { equalBytes, fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { deviceLabel } from "@/keys/domain/device-label";
import { generateEncryptionKeyPair } from "@/keys/infrastructure/key-wrapping";
import { generateIdentityKeyPair, sign } from "@/keys/infrastructure/signing";
import { generateSymmetricKeyBytes } from "@/keys/infrastructure/encryption";
import {
  exportAccountBundle,
  loadAccount,
  markAccountSuperseded,
  validateAccountBundle,
  saveAccountBundle,
  type UnlockedAccount,
} from "@/keys/infrastructure/key-storage";
import {
  clearPendingDeviceHandover,
  loadPendingDeviceHandover,
  savePendingDeviceHandover,
  type PendingDeviceHandover,
} from "../infrastructure/device-handover-storage";
import { listEpochs } from "../infrastructure/epoch-key-storage";
import { accountBundleBytes, endorsementMessage, parseAccountBundle } from "@/keys/infrastructure/labels";
import { detectE2eeSupport } from "@/keys/infrastructure/browser-support";
import { useKeyStore } from "@/keys/application/keys-store";
import { getSupabase, rpc, rpcVoid } from "@/shared/backend/rpc";
import { RequestError, logSyncFailure } from "@/shared/kernel/request-error";
import { keySession } from "./key-session";
import { fetchDirectoryRows, type TrustedKey } from "./trusted-keys";
import { decodeRegisteredKeys, type DirectoryKeyRow } from "@/keys/infrastructure/key-directory-wire";
import { decodeMyKeyringState } from "@/keys/infrastructure/keyring-wire";
import { loadGroupKeys } from "./load-group-keys";
import { wrapEpochsFor, type WrapInput } from "./wrap-epochs";
import { currentSession, type Session } from "@/shared/backend/session";

async function registerGeneration(userId: string): Promise<UnlockedAccount | null> {
  const session = currentSession();
  const [identity, encryption] = await Promise.all([generateIdentityKeyPair(), generateEncryptionKeyPair()]);
  if (!session.isCurrent()) return null;
  const registered = await rpc(
    "register_account_keys",
    {
      p_identity_public_key: toPgBytea(identity.publicRaw),
      p_encryption_public_key: toPgBytea(encryption.publicRaw),
      p_device_label: deviceLabel(navigator.userAgent),
    },
    decodeRegisteredKeys,
  );
  if (!session.isCurrent()) return null;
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
  if (!session.isCurrent()) return null;
  const account = await loadAccount(userId);
  if (!session.isCurrent()) return null;
  if (!account) throw new RequestError("unknown");
  return account;
}

const durableStorageRequests = new Set<string>();

function requestDurableStorage(userId: string): void {
  if (
    Capacitor.isNativePlatform() ||
    typeof navigator.storage?.persist !== "function" ||
    durableStorageRequests.has(userId)
  )
    return;
  durableStorageRequests.add(userId);
  void navigator.storage
    .persist()
    .catch(() => false)
    .then((persisted) => {
      if (!persisted && useKeyStore.getState().userId === userId) useKeyStore.getState().setDurableStorageDenied(true);
    });
}

export function unlockAccountKeys(userId: string): Promise<void> {
  const runKey = `${currentSession().id}:${userId}`;
  const inFlight = keySession.ensuring.get(runKey);
  if (inFlight) return inFlight;
  const run = ensureAccountKeysOnce(userId).finally(() => keySession.ensuring.delete(runKey));
  keySession.ensuring.set(runKey, run);
  return run;
}

async function ensureAccountKeysOnce(userId: string): Promise<void> {
  const session = currentSession();
  const { data } = await getSupabase().auth.getSession();
  if (!session.isCurrent()) return;
  if (data.session?.user.id !== userId) return;
  const store = useKeyStore.getState();
  if (store.account !== null && store.account.userId !== userId) store.setAccount(null);
  store.setUserId(userId);
  const support = await detectE2eeSupport();
  if (!session.isCurrent()) return;
  if (!support.ok) {
    useKeyStore.getState().setSupportFailures(support.failures);
    useKeyStore.getState().setStatus("unsupported");
    return;
  }
  if (!session.isCurrent()) return;
  await completePendingDeviceHandover(userId, session);
  if (!session.isCurrent()) return;
  const local = await loadAccount(userId);
  if (!session.isCurrent()) return;
  if (local) {
    useKeyStore.getState().setAccount(local);
    useKeyStore.getState().setStatus("ready");
    return;
  }
  const rows = await fetchDirectoryRows([userId]);
  if (!session.isCurrent()) return;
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
  await unlockAccountKeys(userId);
  const account = useKeyStore.getState().account;
  if (account?.userId !== userId) throw new RequestError("account_locked");
  return account;
}

export async function settleAccountKeys(): Promise<void> {
  const { account, status } = useKeyStore.getState();
  if (account !== null || status !== "unknown") return;
  await unlockAccountKeys(await sessionUserId()).catch((error: unknown) =>
    logSyncFailure("[keys] the account keys could not be loaded before a read:", error),
  );
}

export async function sessionUserId(): Promise<string> {
  const { data } = await getSupabase().auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) throw new RequestError("unauthenticated");
  return userId;
}

export async function recoveryAccountUserId(): Promise<string> {
  const session = currentSession();
  const userId = await sessionUserId();
  session.assertCurrent();
  return userId;
}

export function assertRecoveryAccount({ userId, session }: { userId: string; session: Session }): void {
  if (!session.isCurrent() || useKeyStore.getState().userId !== userId) {
    throw new RequestError("unauthenticated");
  }
}

/**
 * Registers keys for the session's account when it has none yet, so a first
 * join can enter a keyringed group; keys held only on another device leave
 * this one locked without failing.
 */
export async function ensureSessionAccountKeys(): Promise<void> {
  await unlockAccountKeys(await sessionUserId());
}

export async function startWithoutBackup(): Promise<void> {
  const session = currentSession();
  const { userId, account, status, setStatus } = useKeyStore.getState();
  if (!userId) throw new RequestError("unauthenticated");
  if (status !== "needs_unlock") throw new RequestError("invalid_operation");
  setStatus("unlocking");
  try {
    const restored = account ?? (await registerGeneration(userId));
    if (restored) await finishAccountUnlock(restored, session);
  } catch (error) {
    if (session.isCurrent() && useKeyStore.getState().userId === userId) {
      setStatus("needs_unlock");
    }
    throw error;
  }
}

export async function validateActiveAccountBundle(input: {
  userId: string;
  bundle: Uint8Array;
  session: Session;
}): Promise<UnlockedAccount> {
  assertRecoveryAccount(input);
  const [account, rows] = await Promise.all([validateAccountBundle(input.bundle), fetchDirectoryRows([input.userId])]);
  assertRecoveryAccount(input);
  const active = rows.find((row) => row.userId === input.userId && row.supersededAt === null);
  if (account.userId !== input.userId || !isActiveKey(active, account)) throw new RequestError("stale_account_key");
  return account;
}

function isActiveKey(row: DirectoryKeyRow | undefined, key: Omit<TrustedKey, "userId">): boolean {
  return (
    row?.generation === key.generation &&
    equalBytes(key.identityPublicRaw, fromPgBytea(row.identityPublicKey)) &&
    equalBytes(key.encryptionPublicRaw, fromPgBytea(row.encryptionPublicKey))
  );
}

async function activeDirectoryRow(userId: string): Promise<DirectoryKeyRow | undefined> {
  const rows = await fetchDirectoryRows([userId]);
  return rows.find((row) => row.userId === userId && row.supersededAt === null);
}

export type DeviceHandoverRequest = Omit<TrustedKey, "userId"> & {
  expectedGeneration: number;
  endorsement: Uint8Array;
};

/**
 * Seals the endorsed successor for disconnecting `deviceId` before any request leaves, so a rotation
 * the server committed stays adoptable after a crash; one staged for the same device is reused.
 */
export async function stageDeviceHandover(input: {
  userId: string;
  deviceId: string;
  session: Session;
}): Promise<DeviceHandoverRequest> {
  const { userId, deviceId } = input;
  const { account, status } = useKeyStore.getState();
  assertRecoveryAccount(input);
  if (account?.userId !== userId || status !== "ready") throw new RequestError("account_locked");
  let staged = await loadPendingDeviceHandover(userId);
  assertRecoveryAccount(input);
  if (staged && staged.deviceId !== deviceId) throw new RequestError("device_disconnect_pending");
  if (!staged) {
    if (!isActiveKey(await activeDirectoryRow(userId), account)) throw new RequestError("stale_account_key");
    assertRecoveryAccount(input);
    await loadGroupKeys();
    const [identity, encryption] = await Promise.all([generateIdentityKeyPair(), generateEncryptionKeyPair()]);
    const current = await exportAccountBundle(userId);
    if (current === null) throw new RequestError("account_locked");
    const currentBundle = parseAccountBundle(current);
    if (currentBundle.userId !== userId || currentBundle.generation !== account.generation) {
      throw new RequestError("stale_account_key");
    }
    const successorBundle = accountBundleBytes(
      userId,
      account.generation + 1,
      identity.privatePkcs8,
      encryption.privatePkcs8,
      currentBundle.vendorDataSeed,
    );
    const checked = await validateAccountBundle(successorBundle);
    const keysMatch =
      equalBytes(checked.identityPublicRaw, identity.publicRaw) &&
      equalBytes(checked.encryptionPublicRaw, encryption.publicRaw);
    if (!keysMatch) throw new RequestError("unknown");
    assertRecoveryAccount(input);
    staged = { userId, deviceId, expectedGeneration: account.generation, successorBundle };
    await savePendingDeviceHandover(staged);
  }
  if (staged.expectedGeneration !== account.generation) throw new RequestError("stale_account_key");
  const successor = await validateAccountBundle(staged.successorBundle);
  const { generation, identityPublicRaw, encryptionPublicRaw } = successor;
  const endorsement = await sign(
    account.signingKey,
    endorsementMessage(userId, generation, identityPublicRaw, encryptionPublicRaw),
  );
  assertRecoveryAccount(input);
  return {
    generation,
    identityPublicRaw,
    encryptionPublicRaw,
    expectedGeneration: staged.expectedGeneration,
    endorsement,
  };
}

/** Drops the held account while a handover outcome is unproven, so no write uses a superseded generation. */
export function withholdAccount({ userId, session }: { userId: string; session: Session }): void {
  const store = useKeyStore.getState();
  if (!session.isCurrent() || store.userId !== userId) return;
  store.setAccount(null);
  store.setStatus("unknown");
}

/**
 * The server refused the held generation as superseded. Its stored copy is marked before the session
 * withholds it, so a concurrent check cannot load and re-adopt it.
 */
export async function supersedeHeldAccount(account: UnlockedAccount, session: Session): Promise<void> {
  if (!session.isCurrent()) return;
  await markAccountSuperseded({ userId: account.userId, generation: account.generation });
  const store = useKeyStore.getState();
  if (store.userId !== account.userId || store.account?.generation !== account.generation) return;
  store.setAccount(null);
  store.setStatus("needs_unlock");
}

export async function uploadSelfWraps(
  account: UnlockedAccount,
  session: Session,
  groupId: string,
  wraps: WrapInput[],
): Promise<void> {
  try {
    await rpcVoid("upload_self_wraps", { p_group_id: groupId, p_wraps: wraps });
  } catch (error) {
    if (error instanceof RequestError && error.code === "stale_account_key") {
      await supersedeHeldAccount(account, session);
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
export async function completePendingDeviceHandover(userId: string, session: Session): Promise<void> {
  const scope = { userId, session };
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

async function adoptSuccessor(
  staged: PendingDeviceHandover,
  scope: { userId: string; session: Session },
): Promise<void> {
  const { userId } = scope;
  await saveAccountBundle({ userId, generation: staged.expectedGeneration + 1, bundle: staged.successorBundle });
  assertRecoveryAccount(scope);
  const adopted = await loadAccount(userId);
  if (!adopted || adopted.generation !== staged.expectedGeneration + 1) throw new RequestError("account_locked");
  const { groups } = await rpc("get_my_keyring_state", {}, decodeMyKeyringState);
  for (const { groupId } of groups) {
    const epochs = await listEpochs(userId, groupId);
    assertRecoveryAccount(scope);
    if (epochs.length === 0) continue;
    const wraps = await wrapEpochsFor({ groupId, recipient: adopted, epochs });
    await uploadSelfWraps(adopted, scope.session, groupId, wraps);
    assertRecoveryAccount(scope);
  }
  useKeyStore.getState().setAccount(adopted);
  await loadGroupKeys();
  assertRecoveryAccount(scope);
  await clearPendingDeviceHandover(userId);
  useKeyStore.getState().setStatus("ready");
}

export async function restoreAccountBundle(input: {
  userId: string;
  bundle: Uint8Array;
  session: Session;
}): Promise<void> {
  assertRecoveryAccount(input);
  const { setStatus } = useKeyStore.getState();
  setStatus("unlocking");
  try {
    const account = await validateActiveAccountBundle(input);
    assertRecoveryAccount(input);
    await rpcVoid("register_device", { p_label: deviceLabel(navigator.userAgent) });
    assertRecoveryAccount(input);
    await saveAccountBundle({ userId: input.userId, generation: account.generation, bundle: input.bundle });
    await finishAccountUnlock(account, input.session);
  } catch (error) {
    if (input.session.isCurrent() && useKeyStore.getState().userId === input.userId) {
      setStatus("needs_unlock");
    }
    throw error;
  }
}

async function finishAccountUnlock(account: UnlockedAccount, session: Session): Promise<void> {
  const scope = { userId: account.userId, session };
  assertRecoveryAccount(scope);
  useKeyStore.getState().setAccount(account);
  await loadGroupKeys();
  assertRecoveryAccount(scope);
  useKeyStore.getState().setStatus("ready");
  requestDurableStorage(account.userId);
}
