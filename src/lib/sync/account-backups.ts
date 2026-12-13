import { aeadOpen, aeadSeal, importAeadKey } from "@/lib/e2ee/aead";
import { equalBytes, fromPgBytea, toPgBytea } from "@/lib/e2ee/bytes";
import { sha256 } from "@/lib/e2ee/hash";
import { exportAccountBundle } from "@/lib/e2ee/keystore";
import { accountBackupAad, derivePasskeyBackupKeyBytes } from "@/lib/e2ee/labels";
import { createBackupPasskey, readBackupPasskey } from "@/lib/e2ee/passkey-prf";
import { fail, ok, type Path } from "@/lib/wire";
import { arrayOf, exactKeys, int, isRecord, pgBytea } from "@/lib/ledger/decode-expense";
import { useKeyStore } from "@/stores/key-store";
import { getAuthGeneration, onAuthGenerationChange, rpc, rpcVoid } from "./client";
import { LedgerError } from "./errors";
import {
  assertRecoveryAccount,
  recoveryAccountUserId,
  restoreAccountBundle,
  supersedeHeldAccount,
  validateActiveAccountBundle,
} from "./keys";

export type PasskeyBackupSummary = { id: string; createdAt: string };
export type BackupActionResult = { kind: "ok" } | { kind: "no_prf" | "cancelled" | "not_found" };
type AccountBackup = PasskeyBackupSummary & { generation: number; credentialIdDigest: Uint8Array; sealedBundle: Uint8Array };

const BACKUP_KEYS = ["id", "generation", "credentialIdDigest", "sealedBundle", "createdAt"] as const;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DIGEST_BYTES = 32;
const MAX_SEALED_BYTES = 1024;

function bytesOf(raw: unknown, path: Path): Uint8Array | null {
  const hex = pgBytea(raw, path);
  return hex.ok ? fromPgBytea(hex.value) : null;
}

function decodeBackup(raw: unknown, path: Path) {
  if (!isRecord(raw) || !exactKeys(raw, BACKUP_KEYS, path).ok) return fail<AccountBackup>(path);
  const { id, createdAt } = raw;
  const generation = int(raw.generation, [...path, "generation"]);
  const credentialIdDigest = bytesOf(raw.credentialIdDigest, [...path, "credentialIdDigest"]);
  const sealedBundle = bytesOf(raw.sealedBundle, [...path, "sealedBundle"]);
  if (typeof id !== "string" || !UUID_PATTERN.test(id) || !generation.ok || generation.value < 1
      || typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt))
      || !credentialIdDigest || credentialIdDigest.length !== DIGEST_BYTES
      || !sealedBundle || sealedBundle.length > MAX_SEALED_BYTES) {
    return fail<AccountBackup>(path);
  }
  return ok<AccountBackup>({ id, createdAt, generation: generation.value, credentialIdDigest, sealedBundle });
}

let inventory: { auth: number; generation: number | undefined; read: Promise<AccountBackup[]> } | null = null;
let creating: { auth: number; run: Promise<BackupActionResult> } | null = null;
onAuthGenerationChange(() => {
  inventory = null;
  creating = null;
});

// Only the active generation's backups are listed, so a new generation is a new inventory.
function readBackups(): Promise<AccountBackup[]> {
  const auth = getAuthGeneration();
  const generation = useKeyStore.getState().account?.generation;
  if (inventory?.auth === auth && inventory.generation === generation) return inventory.read;
  const slot = { auth, generation, read: rpc("list_account_key_backups", {}, (raw) => arrayOf(raw, [], decodeBackup)) };
  inventory = slot;
  slot.read.catch(() => {
    if (inventory === slot) inventory = null;
  });
  return slot.read;
}

export async function listPasskeyBackups(): Promise<PasskeyBackupSummary[]> {
  return (await readBackups()).map(({ id, createdAt }) => ({ id, createdAt }));
}

export async function removePasskeyBackup(backupId: string): Promise<void> {
  await rpcVoid("delete_account_key_backup", { p_id: backupId });
  inventory = null;
}

export function createPasskeyBackup(user: { id: string; handle: string }): Promise<BackupActionResult> {
  const auth = getAuthGeneration();
  if (creating?.auth === auth) return creating.run;
  const run = storePasskeyBackup(user, auth).finally(() => {
    if (creating?.run === run) creating = null;
  });
  creating = { auth, run };
  return run;
}

async function storePasskeyBackup(user: { id: string; handle: string }, auth: number): Promise<BackupActionResult> {
  const scope = { userId: user.id, auth };
  assertRecoveryAccount(scope);
  if (useKeyStore.getState().account?.userId !== user.id) throw new LedgerError("account_locked");
  const passkey = await createBackupPasskey(user);
  if (passkey.kind !== "ok") return passkey;
  const bundle = await exportAccountBundle(user.id);
  assertRecoveryAccount(scope);
  if (!bundle) throw new LedgerError("account_locked");
  const account = await validateActiveAccountBundle({ ...scope, bundle });
  if (useKeyStore.getState().account?.generation !== account.generation) throw new LedgerError("stale_account_key");
  const [digest, key] = await Promise.all([
    sha256(passkey.credentialId), derivePasskeyBackupKeyBytes(passkey.output).then(importAeadKey),
  ]);
  const sealed = await aeadSeal(key, bundle, accountBackupAad(user.id, account.generation));
  assertRecoveryAccount(scope);
  try {
    await rpcVoid("store_account_key_backup", {
      p_generation: account.generation, p_credential_id_digest: toPgBytea(digest), p_sealed_bundle: toPgBytea(sealed),
    });
  } catch (error) {
    if (error instanceof LedgerError && error.code === "stale_account_key") {
      await supersedeHeldAccount(account, auth);
    }
    throw error;
  }
  inventory = null;
  return { kind: "ok" };
}

export async function restorePasskeyBackup(): Promise<BackupActionResult> {
  const auth = getAuthGeneration();
  const passkey = await readBackupPasskey();
  if (passkey.kind !== "ok") return passkey;
  const scope = { userId: await recoveryAccountUserId(), auth };
  assertRecoveryAccount(scope);
  const [digest, backups, key] = await Promise.all([
    sha256(passkey.credentialId), readBackups(), derivePasskeyBackupKeyBytes(passkey.output).then(importAeadKey),
  ]);
  assertRecoveryAccount(scope);
  const matches = backups.filter((backup) => equalBytes(backup.credentialIdDigest, digest));
  if (matches.length !== 1) return { kind: "not_found" };
  const bundle = await aeadOpen(key, matches[0].sealedBundle, accountBackupAad(scope.userId, matches[0].generation));
  await restoreAccountBundle({ ...scope, bundle });
  return { kind: "ok" };
}
