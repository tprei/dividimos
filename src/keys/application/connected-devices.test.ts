import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fromPgBytea, toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { makeEpochProof } from "@/keys/infrastructure/epoch-proof";
import { generateEncryptionKeyPair, hpkeOpen } from "@/keys/infrastructure/key-wrapping";
import { generateIdentityKeyPair, importSigningKey, verifySignature } from "@/keys/infrastructure/signing";
import { loadAccount, saveAccountBundle, type UnlockedAccount } from "@/keys/infrastructure/key-storage";
import { loadPendingDeviceHandover } from "../infrastructure/device-handover-storage";
import { saveEpochKey } from "../infrastructure/epoch-key-storage";
import { wipeKeystore } from "../infrastructure/key-database";
import {
  KEYRING_WRAP_INFO,
  accountBundleBytes,
  endorsementMessage,
  keyringWrapAad,
} from "@/keys/infrastructure/labels";
import { useKeyStore } from "@/keys/application/keys-store";
import { disconnectDevice, loadAccountSecurity } from "./connected-devices";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import type * as ClientModule from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { unlockAccountKeys } from "./unlock-account";
import { startNewSession } from "@/shared/backend/session";
import { keyringState } from "@/test/keys-test-fixtures";

const sessionState = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/shared/backend/rpc", async (actual) => ({
  ...(await actual<typeof ClientModule>()),
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
  getSupabase: () => ({
    auth: {
      getSession: async () => ({
        data: { session: sessionState.userId === null ? null : { user: { id: sessionState.userId } } },
      }),
    },
  }),
}));

const ME = "11111111-1111-4111-8111-111111111111";
const G1 = "33333333-3333-4333-8333-333333333333";
const G2 = "44444444-4444-4444-8444-444444444444";
const PHONE = "55555555-5555-4555-8555-555555555555";
const TABLET = "66666666-6666-4666-8666-666666666666";
const LAPTOP = "77777777-7777-4777-8777-777777777777";
const SEEN = "2026-11-26T12:00:00.000Z";

const NO_KEY: Uint8Array = new Uint8Array();
const server = {
  active: { generation: 0, identity: NO_KEY, encryption: NO_KEY },
  previous: null as { identity: Uint8Array; encryption: Uint8Array } | null,
  revoke: applyRevoke,
  failedUploads: 0,
  revokedIds: new Array<string>(),
  epochProofs: new Array<Record<string, unknown>>(),
  uploads: new Array<{ groupId: string; wraps: { epoch: number; sealed: string }[] }>(),
};

async function applyRevoke(args: Record<string, unknown>): Promise<void> {
  server.previous = { identity: server.active.identity, encryption: server.active.encryption };
  server.active = {
    generation: Number(args.p_expected_generation) + 1,
    identity: fromPgBytea(String(args.p_identity_public_key)),
    encryption: fromPgBytea(String(args.p_encryption_public_key)),
  };
  server.revokedIds.push(String(args.p_device_id));
}

const device = (id: string, current: boolean) => ({
  id,
  label: "Celular",
  createdAt: SEEN,
  lastSeenAt: SEEN,
  current,
  revokedAt: server.revokedIds.includes(id) ? SEEN : null,
});

const handlers: Record<string, (fields: Record<string, unknown>) => unknown> = {
  get_account_keys: () => [
    ...(server.active.generation === 2 && server.previous
      ? [
          {
            userId: ME,
            generation: 1,
            identityPublicKey: toPgBytea(server.previous.identity),
            encryptionPublicKey: toPgBytea(server.previous.encryption),
            endorsement: null,
            createdAt: SEEN,
            supersededAt: SEEN,
          },
        ]
      : []),
    {
      userId: ME,
      generation: server.active.generation,
      identityPublicKey: toPgBytea(server.active.identity),
      encryptionPublicKey: toPgBytea(server.active.encryption),
      endorsement: null,
      createdAt: SEEN,
      supersededAt: null,
    },
  ],
  get_my_keyring_state: () =>
    keyringState({ groupIds: [G1, G2], currentEpoch: 2, rotationRequiredAt: SEEN, epochs: server.epochProofs }),
  get_group_keyring_state: (fields) => ({
    currentEpoch: 2,
    rotationRequiredAt: null,
    members: [],
    pending: [],
    myWraps: [],
    epochs: server.epochProofs.filter((proof) => proof.groupId === fields.p_group_id),
  }),
  list_my_devices: () => [device(PHONE, true), device(TABLET, false), device(LAPTOP, false)],
  list_account_key_backups: () =>
    server.active.generation === 1
      ? [
          {
            id: PHONE,
            generation: 1,
            credentialIdDigest: toPgBytea(new Uint8Array(32)),
            sealedBundle: "\\x00",
            createdAt: SEEN,
          },
        ]
      : [],
};

function revokeCalls() {
  return vi.mocked(rpcVoid).mock.calls.filter(([name]) => name === "revoke_device");
}

async function readyAccount(): Promise<UnlockedAccount> {
  const [identity, encryption] = await Promise.all([generateIdentityKeyPair(), generateEncryptionKeyPair()]);
  await saveAccountBundle({
    userId: ME,
    generation: 1,
    bundle: accountBundleBytes(ME, 1, identity.privatePkcs8, encryption.privatePkcs8, new Uint8Array(32).fill(7)),
  });
  server.epochProofs = await Promise.all(
    [
      { groupId: G1, epoch: 1, raw: new Uint8Array(32).fill(1) },
      { groupId: G1, epoch: 2, raw: new Uint8Array(32).fill(2) },
      { groupId: G2, epoch: 2, raw: new Uint8Array(32).fill(3) },
    ].map(async ({ groupId, epoch, raw }) => {
      const { commitment, signature, ...fields } = await makeEpochProof({
        groupId,
        epoch,
        creatorId: ME,
        creatorGeneration: 1,
        raw,
        signingKey: await importSigningKey(identity.privatePkcs8),
      });
      return { ...fields, commitment: toPgBytea(commitment), signature: toPgBytea(signature) };
    }),
  );
  await Promise.all([
    saveEpochKey({ ownerId: ME, groupId: G1, epoch: 1, raw: new Uint8Array(32).fill(1) }),
    saveEpochKey({ ownerId: ME, groupId: G1, epoch: 2, raw: new Uint8Array(32).fill(2) }),
    saveEpochKey({ ownerId: ME, groupId: G2, epoch: 2, raw: new Uint8Array(32).fill(3) }),
  ]);
  server.active = { generation: 1, identity: identity.publicRaw, encryption: encryption.publicRaw };
  const account = (await loadAccount(ME))!;
  useKeyStore.setState({ userId: ME, account, status: "ready" });
  return account;
}

async function expectOldAccountKept(): Promise<void> {
  expect(useKeyStore.getState().account?.generation).toBe(1);
  expect((await loadAccount(ME))?.generation).toBe(1);
  expect(await loadPendingDeviceHandover(ME)).toBeNull();
  expect(server.uploads).toEqual([]);
}

async function restart(): Promise<void> {
  startNewSession();
  useKeyStore.getState().reset();
  await unlockAccountKeys(ME);
}

beforeEach(async () => {
  sessionState.userId = ME;
  vi.clearAllMocks();
  startNewSession();
  useKeyStore.getState().reset();
  await wipeKeystore(ME);
  Object.assign(server, {
    revoke: applyRevoke,
    uploads: [],
    failedUploads: 0,
    revokedIds: [],
    previous: null,
    epochProofs: [],
  });
  vi.mocked(rpc).mockImplementation(
    async (name: string, args: unknown, decode: (raw: unknown) => { ok: boolean; value?: unknown }) => {
      const decoded = decode(handlers[name](Object(args)));
      if (!decoded.ok) throw new RequestError("invalid_wire");
      return decoded.value;
    },
  );
  vi.mocked(rpcVoid).mockImplementation(async (name: string, args: unknown) => {
    const fields = Object(args);
    if (name === "revoke_device") return server.revoke(fields);
    if (name !== "upload_self_wraps") throw new RequestError("unknown");
    if (server.failedUploads-- > 0) throw new RequestError("network");
    server.uploads.push({ groupId: fields.p_group_id, wraps: fields.p_wraps });
  });
});

describe("account devices", () => {
  it("lists only connected devices and keeps the server's current flag over identical labels", async () => {
    await readyAccount();
    server.revokedIds.push(LAPTOP);
    const { devices, backups } = await loadAccountSecurity();
    expect(devices).toEqual([
      { id: PHONE, label: "Celular", lastSeenAt: SEEN, current: true },
      { id: TABLET, label: "Celular", lastSeenAt: SEEN, current: false },
    ]);
    expect(backups).toHaveLength(1);
  });

  it("rotates to an endorsed successor, wraps every held epoch to it and lists no stale backup", async () => {
    const previous = await readyAccount();
    expect((await loadAccountSecurity()).backups).toHaveLength(1);

    await disconnectDevice(TABLET);

    const [[, args]] = revokeCalls();
    const sent = Object(args);
    expect(sent).toMatchObject({ p_device_id: TABLET, p_expected_generation: 1 });
    const adopted = useKeyStore.getState().account!;
    expect(adopted.generation).toBe(2);
    expect(toPgBytea(adopted.identityPublicRaw)).toBe(sent.p_identity_public_key);
    expect(toPgBytea(adopted.encryptionPublicRaw)).toBe(sent.p_encryption_public_key);
    await expect(
      verifySignature(
        previous.identityPublicRaw,
        endorsementMessage(ME, 2, adopted.identityPublicRaw, adopted.encryptionPublicRaw),
        fromPgBytea(sent.p_endorsement),
      ),
    ).resolves.toBe(true);
    expect((await loadAccount(ME))?.generation).toBe(2);
    expect(await loadPendingDeviceHandover(ME)).toBeNull();
    expect(server.uploads.map(({ groupId, wraps }) => [groupId, wraps.map((wrap) => wrap.epoch)])).toEqual([
      [G1, [1, 2]],
      [G2, [2]],
    ]);
    const opened = await hpkeOpen({
      recipientKey: adopted.decryptionKey,
      recipientPublicRaw: adopted.encryptionPublicRaw,
      info: utf8(KEYRING_WRAP_INFO),
      aad: keyringWrapAad(G2, 2, ME, 2),
      sealed: fromPgBytea(server.uploads[1].wraps[0].sealed),
    });
    expect(opened).toEqual(new Uint8Array(32).fill(3));
    expect((await loadAccountSecurity()).backups).toEqual([]);
  });

  it("keeps the old account and drops the staged successor when the server refuses the expected generation", async () => {
    await readyAccount();
    server.revoke = async () => {
      throw new RequestError("stale_account_key");
    };

    await expect(disconnectDevice(TABLET)).rejects.toMatchObject({ code: "stale_account_key" });
    await expectOldAccountKept();
  });

  it("refuses a stale local generation before staging or revoking anything", async () => {
    await readyAccount();
    server.active = { ...server.active, generation: 2 };

    await expect(disconnectDevice(TABLET)).rejects.toMatchObject({ code: "stale_account_key" });

    expect(revokeCalls()).toHaveLength(0);
    expect(await loadPendingDeviceHandover(ME)).toBeNull();
  });

  it("keeps an unanswered disconnect staged and adopts its known successor on the next run without revoking again", async () => {
    await readyAccount();
    server.revoke = async (args) => {
      await applyRevoke(args);
      throw new RequestError("network");
    };

    await expect(disconnectDevice(TABLET)).rejects.toMatchObject({ code: "network" });
    expect(useKeyStore.getState()).toMatchObject({ status: "unknown", account: null });
    expect(await loadPendingDeviceHandover(ME)).not.toBeNull();

    await restart();

    expect(revokeCalls()).toHaveLength(1);
    expect(useKeyStore.getState()).toMatchObject({ status: "ready", account: { generation: 2 } });
    expect(await loadPendingDeviceHandover(ME)).toBeNull();
    expect(server.uploads.map(({ groupId }) => groupId)).toEqual([G1, G2]);
  });

  it("commits nothing across an auth change after the server ack and resumes from the staged bundle", async () => {
    await readyAccount();
    server.revoke = async (args) => {
      await applyRevoke(args);
      startNewSession();
    };

    await expect(disconnectDevice(TABLET)).rejects.toMatchObject({ code: "unauthenticated" });
    expect(useKeyStore.getState().account?.generation).toBe(1);
    expect((await loadAccount(ME))?.generation).toBe(1);
    expect(server.uploads).toEqual([]);

    await restart();

    expect(revokeCalls()).toHaveLength(1);
    expect(useKeyStore.getState().account?.generation).toBe(2);
    expect(await loadPendingDeviceHandover(ME)).toBeNull();
  });

  it("never adopts a successor that the directory does not show exactly", async () => {
    await readyAccount();
    const [identity, encryption] = await Promise.all([generateIdentityKeyPair(), generateEncryptionKeyPair()]);
    server.revoke = async () => {
      server.active = { generation: 2, identity: identity.publicRaw, encryption: encryption.publicRaw };
    };

    await expect(disconnectDevice(TABLET)).rejects.toMatchObject({ code: "stale_account_key" });
    await expectOldAccountKept();
  });

  it("keeps the staged successor through a failed self-wrap upload and wraps again on resume", async () => {
    await readyAccount();
    server.failedUploads = 2;

    await expect(disconnectDevice(TABLET)).rejects.toMatchObject({ code: "network" });
    expect(await loadPendingDeviceHandover(ME)).not.toBeNull();
    await expect(restart()).rejects.toMatchObject({ code: "network" });
    expect(useKeyStore.getState()).toMatchObject({ status: "unknown", account: null });
    expect(await loadPendingDeviceHandover(ME)).not.toBeNull();

    await restart();

    expect(revokeCalls()).toHaveLength(1);
    expect(server.uploads.map(({ groupId }) => groupId)).toEqual([G1, G2]);
    expect(useKeyStore.getState().account?.generation).toBe(2);
    expect(await loadPendingDeviceHandover(ME)).toBeNull();
  });

  it("asks to finish an unconfirmed disconnect before another and retries it with the same successor", async () => {
    await readyAccount();
    server.revoke = async () => {
      throw new RequestError("network");
    };
    await expect(disconnectDevice(TABLET)).rejects.toMatchObject({ code: "network" });

    await expect(disconnectDevice(LAPTOP)).rejects.toMatchObject({ code: "device_disconnect_pending" });
    expect(revokeCalls()).toHaveLength(1);

    server.revoke = applyRevoke;
    await disconnectDevice(TABLET);

    const [[, first], [, retry]] = revokeCalls();
    expect(retry).toEqual(first);
    expect(useKeyStore.getState().account?.generation).toBe(2);
    expect(server.revokedIds).toEqual([TABLET]);
  });
});
