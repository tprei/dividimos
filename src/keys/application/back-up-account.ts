import { z } from "zod/mini";
import { aeadOpen, aeadSeal, importAeadKey } from "@/keys/infrastructure/encryption";
import { equalBytes, fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { sha256 } from "@/keys/infrastructure/hash";
import { exportAccountBundle } from "@/keys/infrastructure/key-storage";
import { accountBackupAad, derivePasskeyBackupKeyBytes } from "@/keys/infrastructure/labels";
import { createBackupPasskey, readBackupPasskey } from "@/keys/infrastructure/passkey";
import { decodeWire, pgByteaWithin, WireInt, WireString } from "@/shared/kernel/wire";
import { useKeyStore } from "@/keys/application/keys-store";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { getAuthGeneration, onAuthGenerationChange } from "@/shared/backend/session";
import { RequestError } from "@/shared/kernel/request-error";
import {
  assertRecoveryAccount,
  recoveryAccountUserId,
  restoreAccountBundle,
  supersedeHeldAccount,
  validateActiveAccountBundle,
} from "./unlock-account";

export type PasskeyBackupSummary = { id: string; createdAt: string };
export type BackupActionResult = { kind: "ok" } | { kind: "no_prf" | "cancelled" | "not_found" };
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const DIGEST_BYTES = 32;
const MAX_SEALED_BYTES = 1024;

const BackupSchema = z.strictObject({
  id: WireString.check(z.regex(UUID_PATTERN)),
  generation: WireInt.check(z.gte(1)),
  credentialIdDigest: z.pipe(pgByteaWithin(DIGEST_BYTES, DIGEST_BYTES), z.transform(fromPgBytea)),
  sealedBundle: z.pipe(pgByteaWithin(1, MAX_SEALED_BYTES), z.transform(fromPgBytea)),
  createdAt: WireString.check(z.refine((time) => Number.isFinite(Date.parse(time)))),
});

const BackupListSchema = z.array(BackupSchema);

type AccountBackup = z.output<typeof BackupSchema>;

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
  const slot = {
    auth, generation, read: rpc("list_account_key_backups", {}, (raw) => decodeWire(BackupListSchema, raw)),
  };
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
  if (useKeyStore.getState().account?.userId !== user.id) throw new RequestError("account_locked");
  const passkey = await createBackupPasskey(user);
  if (passkey.kind !== "ok") return passkey;
  const bundle = await exportAccountBundle(user.id);
  assertRecoveryAccount(scope);
  if (!bundle) throw new RequestError("account_locked");
  const account = await validateActiveAccountBundle({ ...scope, bundle });
  if (useKeyStore.getState().account?.generation !== account.generation) throw new RequestError("stale_account_key");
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
    if (error instanceof RequestError && error.code === "stale_account_key") {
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
