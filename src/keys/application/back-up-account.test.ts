import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { aeadSeal, importAeadKey } from "@/keys/infrastructure/encryption";
import { toPgBytea } from "@/shared/kernel/bytes";
import { sha256 } from "@/keys/infrastructure/hash";
import { generateEncryptionKeyPair } from "@/keys/infrastructure/key-wrapping";
import { generateIdentityKeyPair } from "@/keys/infrastructure/signing";
import { loadAccount, saveAccountBundle } from "@/keys/infrastructure/key-storage";
import { wipeKeystore } from "../infrastructure/key-database";
import { accountBackupAad, accountBundleBytes, derivePasskeyBackupKeyBytes } from "@/keys/infrastructure/labels";
import { createBackupPasskey, readBackupPasskey } from "@/keys/infrastructure/passkey";
import { useKeyStore } from "@/keys/application/keys-store";
import { wireMutations } from "@/test/wire-mutations";
import { createPasskeyBackup, listPasskeyBackups, removePasskeyBackup, restorePasskeyBackup } from "./back-up-account";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import type * as ClientModule from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { startNewSession } from "@/shared/backend/session";

vi.mock("@/shared/backend/rpc", async (actual) => ({
  ...(await actual<typeof ClientModule>()),
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
  getSupabase: () => ({ auth: { getSession: async () => ({ data: { session: { user: { id: ME } } } }) } }),
}));
vi.mock("@/keys/infrastructure/passkey", () => ({ createBackupPasskey: vi.fn(), readBackupPasskey: vi.fn() }));

const ME = "11111111-1111-4111-8111-111111111111";
const USER = { id: ME, handle: "ana" };
const CREATED_AT = "2026-11-26T12:00:00.000Z";
const BACKUP_ID = "22222222-2222-4222-8222-222222222222";
const FIRST = { credentialId: new Uint8Array(16).fill(1), output: new Uint8Array(32).fill(2) };
const SECOND = { credentialId: new Uint8Array(16).fill(3), output: new Uint8Array(32).fill(4) };
type BackupRow = {
  id: string;
  generation: number;
  createdAt: string;
  credentialIdDigest: string;
  sealedBundle: string;
};
let wire: Record<string, unknown> & { list_account_key_backups: BackupRow[] };
let backupSequence = 0;

async function accountKeys(generation: number) {
  const [identity, encryption] = await Promise.all([generateIdentityKeyPair(), generateEncryptionKeyPair()]);
  return {
    bundle: accountBundleBytes(
      ME,
      generation,
      identity.privatePkcs8,
      encryption.privatePkcs8,
      new Uint8Array(32).fill(7),
    ),
    row: {
      userId: ME,
      generation,
      identityPublicKey: toPgBytea(identity.publicRaw),
      encryptionPublicKey: toPgBytea(encryption.publicRaw),
      endorsement: null,
      createdAt: CREATED_AT,
      supersededAt: null,
    },
  };
}

async function backupRow(input: { passkey: typeof FIRST; generation: number; sealed: Uint8Array }): Promise<BackupRow> {
  return {
    id: BACKUP_ID,
    generation: input.generation,
    createdAt: CREATED_AT,
    credentialIdDigest: toPgBytea(await sha256(input.passkey.credentialId)),
    sealedBundle: toPgBytea(input.sealed),
  };
}

async function seal(input: { passkey: typeof FIRST; bundle: Uint8Array; userId: string; generation: number }) {
  const key = await importAeadKey(await derivePasskeyBackupKeyBytes(input.passkey.output));
  return aeadSeal(key, input.bundle, accountBackupAad(input.userId, input.generation));
}

function freshDevice(): void {
  startNewSession();
  useKeyStore.getState().reset();
  useKeyStore.getState().setUserId(ME);
  useKeyStore.getState().setStatus("needs_unlock");
}

beforeEach(async () => {
  vi.resetAllMocks();
  await wipeKeystore(ME);
  freshDevice();
  wire = { list_account_key_backups: [], get_my_keyring_state: { groups: [], wraps: [], pending: [], epochs: [] } };
  backupSequence = 0;
  vi.mocked(rpc).mockImplementation(async (name, _args, decode) => {
    const decoded = decode(wire[name]);
    if (!decoded.ok) throw new RequestError("invalid_wire");
    return decoded.value;
  });
  vi.mocked(rpcVoid).mockImplementation(async (name, args) => {
    if (name === "store_account_key_backup" && args && "p_credential_id_digest" in args) {
      const { p_generation, p_credential_id_digest, p_sealed_bundle } = args;
      const rows = wire.list_account_key_backups;
      const row = rows.find((row) => row.credentialIdDigest === p_credential_id_digest);
      if (row) {
        row.generation = p_generation;
        row.sealedBundle = p_sealed_bundle;
      } else {
        rows.push({
          id: `2222222${backupSequence++}-2222-4222-8222-222222222222`,
          generation: p_generation,
          createdAt: CREATED_AT,
          credentialIdDigest: p_credential_id_digest,
          sealedBundle: p_sealed_bundle,
        });
      }
    }
    if (name === "delete_account_key_backup" && args && "p_id" in args) {
      const { p_id } = args;
      wire.list_account_key_backups = wire.list_account_key_backups.filter((row) => row.id !== p_id);
    }
  });
});

it("stores one backup per passkey under distinct digests, restores either one, and deleting one keeps the other", async () => {
  const keys = await accountKeys(1);
  wire.get_account_keys = [keys.row];
  await saveAccountBundle({ userId: ME, generation: 1, bundle: keys.bundle });
  useKeyStore.getState().setAccount(await loadAccount(ME));
  useKeyStore.getState().setStatus("ready");
  vi.mocked(createBackupPasskey)
    .mockResolvedValueOnce({ kind: "ok", ...FIRST })
    .mockResolvedValueOnce({ kind: "ok", ...SECOND });

  await expect(Promise.all([createPasskeyBackup(USER), createPasskeyBackup(USER)])).resolves.toEqual([
    { kind: "ok" },
    { kind: "ok" },
  ]);
  await expect(createPasskeyBackup(USER)).resolves.toEqual({ kind: "ok" });
  expect(createBackupPasskey).toHaveBeenCalledTimes(2);
  const stored = vi
    .mocked(rpcVoid)
    .mock.calls.flatMap(([name, args]) =>
      name === "store_account_key_backup" && args && "p_credential_id_digest" in args ? [args] : [],
    );
  expect(stored.map((args) => args.p_credential_id_digest)).toEqual([
    toPgBytea(await sha256(FIRST.credentialId)),
    toPgBytea(await sha256(SECOND.credentialId)),
  ]);
  expect(stored.map((args) => args.p_generation)).toEqual([1, 1]);
  expect(wire.list_account_key_backups).toHaveLength(2);

  await wipeKeystore(ME);
  freshDevice();
  await expect(listPasskeyBackups()).resolves.toHaveLength(2);
  for (const passkey of [FIRST, SECOND]) {
    vi.mocked(readBackupPasskey).mockResolvedValueOnce({ kind: "ok", ...passkey });
    await expect(restorePasskeyBackup()).resolves.toEqual({ kind: "ok" });
    expect((await loadAccount(ME))?.generation).toBe(1);
    expect(useKeyStore.getState().status).toBe("ready");
    await wipeKeystore(ME);
    freshDevice();
  }

  const [goneRow] = wire.list_account_key_backups;
  expect(goneRow.credentialIdDigest).toEqual(toPgBytea(await sha256(FIRST.credentialId)));
  await removePasskeyBackup(goneRow.id);
  expect(wire.list_account_key_backups).toHaveLength(1);
  expect(wire.list_account_key_backups[0]?.credentialIdDigest).toEqual(toPgBytea(await sha256(SECOND.credentialId)));

  vi.mocked(readBackupPasskey).mockResolvedValueOnce({ kind: "ok", ...FIRST });
  await expect(restorePasskeyBackup()).resolves.toEqual({ kind: "not_found" });
  expect(rpcVoid).toHaveBeenLastCalledWith("delete_account_key_backup", { p_id: goneRow.id });

  vi.mocked(readBackupPasskey).mockResolvedValueOnce({ kind: "ok", ...SECOND });
  await expect(restorePasskeyBackup()).resolves.toEqual({ kind: "ok" });
  expect((await loadAccount(ME))?.generation).toBe(1);
  expect(useKeyStore.getState().status).toBe("ready");
  expect(rpcVoid).toHaveBeenLastCalledWith("register_device", { p_label: expect.any(String) });
});

it("keeps a single row when the same authenticator re-registers an existing credential", async () => {
  const keys = await accountKeys(1);
  wire.get_account_keys = [keys.row];
  await saveAccountBundle({ userId: ME, generation: 1, bundle: keys.bundle });
  useKeyStore.getState().setAccount(await loadAccount(ME));
  useKeyStore.getState().setStatus("ready");
  vi.mocked(createBackupPasskey).mockResolvedValue({ kind: "ok", ...FIRST });

  await expect(createPasskeyBackup(USER)).resolves.toEqual({ kind: "ok" });
  await expect(createPasskeyBackup(USER)).resolves.toEqual({ kind: "ok" });
  const stored = vi
    .mocked(rpcVoid)
    .mock.calls.flatMap(([name, args]) =>
      name === "store_account_key_backup" && args && "p_credential_id_digest" in args ? [args] : [],
    );
  expect(stored).toHaveLength(2);
  expect(stored[1]?.p_credential_id_digest).toEqual(stored[0]?.p_credential_id_digest);
  expect(wire.list_account_key_backups).toHaveLength(1);
  expect(wire.list_account_key_backups[0]?.credentialIdDigest).toEqual(toPgBytea(await sha256(FIRST.credentialId)));
  expect(wire.list_account_key_backups[0]?.sealedBundle).toEqual(stored[1]?.p_sealed_bundle);

  await wipeKeystore(ME);
  freshDevice();
  vi.mocked(readBackupPasskey).mockResolvedValueOnce({ kind: "ok", ...FIRST });
  await expect(restorePasskeyBackup()).resolves.toEqual({ kind: "ok" });
  expect((await loadAccount(ME))?.generation).toBe(1);
  expect(useKeyStore.getState().status).toBe("ready");
});

it("marks the held account superseded when the directory refuses a backup as stale", async () => {
  const keys = await accountKeys(1);
  wire.get_account_keys = [keys.row];
  await saveAccountBundle({ userId: ME, generation: 1, bundle: keys.bundle });
  useKeyStore.getState().setAccount(await loadAccount(ME));
  useKeyStore.getState().setStatus("ready");
  vi.mocked(createBackupPasskey).mockResolvedValue({ kind: "ok", ...FIRST });
  vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("stale_account_key"));

  await expect(createPasskeyBackup(USER)).rejects.toMatchObject({ code: "stale_account_key" });
  expect(useKeyStore.getState().account).toBeNull();
  expect(useKeyStore.getState().status).toBe("needs_unlock");
  await expect(loadAccount(ME)).resolves.toBeNull();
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
  for (const { bundle, generation } of [
    { bundle: superseded.bundle, generation: 1 },
    { bundle: impostor.bundle, generation: 2 },
  ]) {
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

async function backupAccepted(raw: unknown): Promise<boolean> {
  let accepted = false;
  freshDevice();
  vi.mocked(rpc).mockImplementationOnce(async (_name, _args, decode) => {
    accepted = decode([raw]).ok;
    return [];
  });
  await listPasskeyBackups();
  return accepted;
}

it("accepts only the backup mutations the old decoder accepted", async () => {
  const row = await backupRow({ passkey: FIRST, generation: 1, sealed: new Uint8Array(1) });
  const accepted: string[] = [];
  for (const { label, value } of wireMutations(row)) {
    if (await backupAccepted(value)) accepted.push(label);
  }
  expect(accepted).toEqual(["generation=1", "generation=2^31", "generation=2^53", "sealedBundle=bytea"]);
});

describe("rejects malformed backup rows before restore", () => {
  it.each([
    ["an extra key", { extra: 1 }],
    ["a generation of zero", { generation: 0 }],
    ["a 31-byte digest", { credentialIdDigest: toPgBytea(new Uint8Array(31)) }],
    ["a 33-byte digest", { credentialIdDigest: toPgBytea(new Uint8Array(33)) }],
    ["a 1025-byte sealed bundle", { sealedBundle: toPgBytea(new Uint8Array(1025)) }],
    ["a non-canonical id", { id: "AAAAAAAA-2222-4222-8222-222222222222" }],
    ["an unparseable date", { createdAt: "yesterday" }],
  ])("rejects a backup row with %s", async (_label, patch) => {
    const row = await backupRow({ passkey: FIRST, generation: 1, sealed: new Uint8Array(1) });
    expect(await backupAccepted({ ...row, ...patch })).toBe(false);
    expect(readBackupPasskey).not.toHaveBeenCalled();
  });

  it("accepts a sealed bundle of exactly 1024 bytes", async () => {
    const row = await backupRow({ passkey: FIRST, generation: 1, sealed: new Uint8Array(1024) });
    expect(await backupAccepted(row)).toBe(true);
  });
});
