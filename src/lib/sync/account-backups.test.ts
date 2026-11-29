import "fake-indexeddb/auto";
import { beforeEach, expect, it, vi } from "vitest";
import { aeadSeal, importAeadKey } from "@/lib/e2ee/aead";
import { toPgBytea } from "@/lib/e2ee/bytes";
import { sha256 } from "@/lib/e2ee/hash";
import { generateEncryptionKeyPair } from "@/lib/e2ee/hpke";
import { generateIdentityKeyPair } from "@/lib/e2ee/identity";
import { loadAccount, saveAccountBundle, wipeKeystore } from "@/lib/e2ee/keystore";
import { accountBackupAad, accountBundleBytes, derivePasskeyBackupKeyBytes } from "@/lib/e2ee/labels";
import { createBackupPasskey, readBackupPasskey } from "@/lib/e2ee/passkey-prf";
import { useKeyStore } from "@/stores/key-store";
import { createPasskeyBackup, listPasskeyBackups, restorePasskeyBackup } from "./account-backups";
import { advanceAuthGeneration, rpc, rpcVoid } from "./client";
import type * as ClientModule from "./client";
import { LedgerError } from "./errors";

vi.mock("./client", async (actual) => ({
  ...await actual<typeof ClientModule>(),
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
  getSupabase: () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: ME } } } }) } }),
}));
vi.mock("@/lib/e2ee/passkey-prf", () => ({ createBackupPasskey: vi.fn(), readBackupPasskey: vi.fn() }));

const ME = "11111111-1111-4111-8111-111111111111";
const USER = { id: ME, handle: "ana" };
const CREATED_AT = "2026-11-26T12:00:00.000Z";
const BACKUP_ID = "22222222-2222-4222-8222-222222222222";
const FIRST = { credentialId: new Uint8Array(16).fill(1), output: new Uint8Array(32).fill(2) };
const SECOND = { credentialId: new Uint8Array(16).fill(3), output: new Uint8Array(32).fill(4) };
let wire: Record<string, unknown>;

async function accountKeys(generation: number) {
  const [identity, encryption] = await Promise.all([generateIdentityKeyPair(), generateEncryptionKeyPair()]);
  return {
    bundle: accountBundleBytes(ME, generation, identity.privatePkcs8, encryption.privatePkcs8),
    row: { userId: ME, generation, identityPublicKey: toPgBytea(identity.publicRaw), encryptionPublicKey: toPgBytea(encryption.publicRaw),
      endorsement: null, createdAt: CREATED_AT, supersededAt: null },
  };
}

async function backupRow(input: { passkey: typeof FIRST; generation: number; sealed: Uint8Array }) {
  return { id: BACKUP_ID, generation: input.generation, createdAt: CREATED_AT,
    credentialIdDigest: toPgBytea(await sha256(input.passkey.credentialId)), sealedBundle: toPgBytea(input.sealed) };
}

async function seal(input: { passkey: typeof FIRST; bundle: Uint8Array; userId: string; generation: number }) {
  const key = await importAeadKey(await derivePasskeyBackupKeyBytes(input.passkey.output));
  return aeadSeal(key, input.bundle, accountBackupAad(input.userId, input.generation));
}

function freshDevice(): void {
  advanceAuthGeneration();
  useKeyStore.getState().reset();
  useKeyStore.getState().setUserId(ME);
  useKeyStore.getState().setStatus("needs_unlock");
}

beforeEach(async () => {
  vi.resetAllMocks();
  await wipeKeystore();
  freshDevice();
  wire = { list_account_key_backups: [], get_my_keyring_state: { groups: [], wraps: [], pending: [], epochs: [] } };
  vi.mocked(rpc).mockImplementation(async (name, _args, decode) => {
    const decoded = decode(wire[name]);
    if (!decoded.ok) throw new LedgerError("invalid_wire");
    return decoded.value;
  });
  vi.mocked(rpcVoid).mockResolvedValue();
});

it("stores one backup per passkey under distinct digests and restores the one the browser returns", async () => {
  const keys = await accountKeys(1);
  wire.get_account_keys = [keys.row];
  await saveAccountBundle({ userId: ME, generation: 1, bundle: keys.bundle });
  useKeyStore.getState().setAccount(await loadAccount(ME));
  useKeyStore.getState().setStatus("ready");
  vi.mocked(createBackupPasskey).mockResolvedValueOnce({ kind: "ok", ...FIRST }).mockResolvedValueOnce({ kind: "ok", ...SECOND });

  await expect(Promise.all([createPasskeyBackup(USER), createPasskeyBackup(USER)])).resolves.toEqual([{ kind: "ok" }, { kind: "ok" }]);
  await expect(createPasskeyBackup(USER)).resolves.toEqual({ kind: "ok" });
  expect(createBackupPasskey).toHaveBeenCalledTimes(2);
  const stored = vi.mocked(rpcVoid).mock.calls.flatMap(([name, args]) =>
    name === "store_account_key_backup" && args && "p_credential_id_digest" in args ? [args] : []);
  expect(stored.map((args) => args.p_credential_id_digest)).toEqual([
    toPgBytea(await sha256(FIRST.credentialId)), toPgBytea(await sha256(SECOND.credentialId)),
  ]);
  expect(stored.map((args) => args.p_generation)).toEqual([1, 1]);

  await wipeKeystore();
  freshDevice();
  wire.list_account_key_backups = stored.map((args, index) => ({ id: `2222222${index}-2222-4222-8222-222222222222`, generation: 1,
    credentialIdDigest: args.p_credential_id_digest, sealedBundle: args.p_sealed_bundle, createdAt: CREATED_AT }));
  await expect(listPasskeyBackups()).resolves.toHaveLength(2);
  vi.mocked(readBackupPasskey).mockResolvedValue({ kind: "ok", ...SECOND });
  await expect(restorePasskeyBackup()).resolves.toEqual({ kind: "ok" });
  expect((await loadAccount(ME))?.generation).toBe(1);
  expect(useKeyStore.getState().status).toBe("ready");
  expect(rpcVoid).toHaveBeenLastCalledWith("register_device", { p_label: expect.any(String) });
});

it("refuses a backup sealed for another account or generation, or tampered, before storing keys", async () => {
  const keys = await accountKeys(2);
  const sealed = await seal({ passkey: FIRST, bundle: keys.bundle, userId: ME, generation: 2 });
  sealed[sealed.length - 1] ^= 1;
  for (const candidate of [
    await seal({ passkey: FIRST, bundle: keys.bundle, userId: ME, generation: 1 }),
    await seal({ passkey: FIRST, bundle: keys.bundle, userId: "33333333-3333-4333-8333-333333333333", generation: 2 }),
    sealed,
  ]) {
    freshDevice();
    wire.list_account_key_backups = [await backupRow({ passkey: FIRST, generation: 2, sealed: candidate })];
    vi.mocked(readBackupPasskey).mockResolvedValue({ kind: "ok", ...FIRST });
    await expect(restorePasskeyBackup()).rejects.toMatchObject({ code: "decrypt_failed" });
  }
  expect(rpcVoid).not.toHaveBeenCalled();
  expect(await loadAccount(ME)).toBeNull();
});

it("leaves the device locked when the opened bundle isn't the active generation's keys", async () => {
  const [superseded, active, impostor] = await Promise.all([accountKeys(1), accountKeys(2), accountKeys(2)]);
  wire.get_account_keys = [active.row];
  for (const { bundle, generation } of [{ bundle: superseded.bundle, generation: 1 }, { bundle: impostor.bundle, generation: 2 }]) {
    freshDevice();
    const sealed = await seal({ passkey: FIRST, bundle, userId: ME, generation });
    wire.list_account_key_backups = [await backupRow({ passkey: FIRST, generation, sealed })];
    vi.mocked(readBackupPasskey).mockResolvedValue({ kind: "ok", ...FIRST });
    await expect(restorePasskeyBackup()).rejects.toMatchObject({ code: "stale_account_key" });
    expect(useKeyStore.getState().status).toBe("needs_unlock");
  }
  expect(rpcVoid).not.toHaveBeenCalled();
  expect(await loadAccount(ME)).toBeNull();
});

it("reports a dismissed prompt or an unknown passkey without restoring", async () => {
  vi.mocked(readBackupPasskey).mockResolvedValueOnce({ kind: "cancelled" });
  await expect(restorePasskeyBackup()).resolves.toEqual({ kind: "cancelled" });
  expect(rpc).not.toHaveBeenCalled();
  const keys = await accountKeys(1);
  const sealed = await seal({ passkey: FIRST, bundle: keys.bundle, userId: ME, generation: 1 });
  const row = await backupRow({ passkey: FIRST, generation: 1, sealed });
  wire.list_account_key_backups = [row];
  vi.mocked(readBackupPasskey).mockResolvedValueOnce({ kind: "ok", ...SECOND });
  await expect(restorePasskeyBackup()).resolves.toEqual({ kind: "not_found" });
  expect(rpcVoid).not.toHaveBeenCalled();
  wire.list_account_key_backups = [{ ...row, credentialIdDigest: "\\x00" }];
  freshDevice();
  await expect(listPasskeyBackups()).rejects.toMatchObject({ code: "invalid_wire" });
});
