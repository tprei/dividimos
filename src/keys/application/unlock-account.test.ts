import { authState, respondWith, resetKeysTest, useLocalAccount } from "@/test/keys-test-support";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { aeadOpen, aeadSeal } from "@/keys/infrastructure/encryption";
import { utf8 } from "@/shared/kernel/bytes";
import { deviceLabel } from "@/keys/domain/device-label";
import { loadAccount, saveAccountBundle, validateAccountBundle } from "@/keys/infrastructure/key-storage";
import { loadPendingDeviceHandover, savePendingDeviceHandover } from "../infrastructure/device-handover-storage";
import { wipeKeystore } from "../infrastructure/key-database";
import { accountBundleBytes } from "@/keys/infrastructure/labels";
import { detectE2eeSupport } from "@/keys/infrastructure/browser-support";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import {
  unlockAccountKeys,
  restoreAccountBundle,
  settleAccountKeys,
  stageDeviceHandover,
  startWithoutBackup,
  supersedeHeldAccount,
} from "./unlock-account";
import { DEVICE_ID, G1, keyRow, makeKeys, ME, OTHER, type Generated, VENDOR_SEED } from "@/test/keys-test-fixtures";
import { loadGroupKeys } from "./load-group-keys";
import { newGroupKeyring } from "./rotate-group-key";
import { useKeyStore } from "@/keys/application/keys-store";
import { currentSession } from "@/shared/backend/session";

async function stageHandover(): Promise<Generated> {
  const successor = await makeKeys();
  await savePendingDeviceHandover({
    userId: ME,
    deviceId: DEVICE_ID,
    expectedGeneration: 1,
    successorBundle: accountBundleBytes(
      ME,
      2,
      successor.identity.privatePkcs8,
      successor.encryption.privatePkcs8,
      new Uint8Array(32).fill(7),
    ),
  });
  return successor;
}

describe("keys", () => {
  beforeEach(resetKeysTest);

  it("registers silently on first sign-in and becomes ready", async () => {
    respondWith({
      get_account_keys: () => [],
      register_account_keys: () => ({ generation: 1, deviceId: DEVICE_ID }),
    });

    await unlockAccountKeys(ME);

    expect(useKeyStore.getState().status).toBe("ready");
    expect(useKeyStore.getState().account?.generation).toBe(1);
    expect(rpc).toHaveBeenCalledWith("get_account_keys", { p_user_ids: [ME] }, expect.any(Function));
    expect(rpc).toHaveBeenCalledWith(
      "register_account_keys",
      {
        p_identity_public_key: expect.stringMatching(/^\\x[0-9a-f]{64}$/),
        p_encryption_public_key: expect.stringMatching(/^\\x[0-9a-f]{64}$/),
        p_device_label: deviceLabel(navigator.userAgent),
      },
      expect.any(Function),
    );
    expect((await loadAccount(ME))?.generation).toBe(1);
  });

  it("asks this browser once to keep a new account's keys and flags the backup offer when it refuses", async () => {
    const persist = vi.fn(async () => false);
    vi.stubGlobal("navigator", { userAgent: navigator.userAgent, storage: { persist } });
    try {
      respondWith({
        get_account_keys: () => [],
        register_account_keys: () => ({ generation: 1, deviceId: DEVICE_ID }),
        get_my_keyring_state: () => ({ groups: [], wraps: [], pending: [], epochs: [] }),
      });
      await unlockAccountKeys(ME);
      await vi.waitFor(() => expect(useKeyStore.getState().durableStorageDenied).toBe(true));
      useKeyStore.getState().setStatus("needs_unlock");
      await startWithoutBackup();
      expect(persist).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("reports needs_unlock when the server holds keys this device cannot open", async () => {
    const mine = await makeKeys();
    respondWith({
      get_account_keys: () => [keyRow({ userId: ME, generation: 2, keys: mine })],
    });

    await unlockAccountKeys(ME);

    expect(useKeyStore.getState().status).toBe("needs_unlock");
    expect(useKeyStore.getState().account).toBeNull();
    expect(rpc).not.toHaveBeenCalledWith("register_account_keys", expect.anything(), expect.any(Function));
  });

  it("settles a read on the shell's key check once, and leaves a locked device alone", async () => {
    const mine = await makeKeys();
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 2, keys: mine })] });

    const shell = unlockAccountKeys(ME);
    await settleAccountKeys();
    expect(useKeyStore.getState().status).toBe("needs_unlock");
    await shell;
    await settleAccountKeys();

    expect(rpc).toHaveBeenCalledOnce();
  });

  it("lets a read continue when the key check fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    respondWith({
      get_account_keys: () => {
        throw new RequestError("network");
      },
    });

    await expect(settleAccountKeys()).resolves.toBeUndefined();

    expect(useKeyStore.getState().status).toBe("unknown");
  });

  it("withholds a held account the server refused as superseded and never re-adopts it", async () => {
    useKeyStore.getState().setUserId(ME);
    await useLocalAccount();
    const held = useKeyStore.getState().account!;
    const successor = await makeKeys();
    respondWith({
      get_account_keys: () => [keyRow({ userId: ME, generation: 2, keys: successor })],
    });

    await supersedeHeldAccount(held, currentSession());

    expect(useKeyStore.getState().account).toBeNull();
    expect(useKeyStore.getState().status).toBe("needs_unlock");
    expect(await loadAccount(ME)).toBeNull();

    await unlockAccountKeys(ME);

    expect(useKeyStore.getState().account).toBeNull();
    expect(useKeyStore.getState().status).toBe("needs_unlock");
    expect(rpc).not.toHaveBeenCalledWith("register_account_keys", expect.anything(), expect.any(Function));
  });

  it("requires the user, generation and both directory keys before registering or storing", async () => {
    const [keys, different] = await Promise.all([makeKeys(), makeKeys()]);
    const row = keyRow({ userId: ME, generation: 1, keys });
    useKeyStore.getState().setUserId(ME);
    for (const [userId, generation, identity, encryption] of [
      [OTHER, 1, keys.identity, keys.encryption],
      [ME, 2, keys.identity, keys.encryption],
      [ME, 1, different.identity, keys.encryption],
      [ME, 1, keys.identity, different.encryption],
    ] as const) {
      respondWith({ get_account_keys: () => [row] });
      const bundle = accountBundleBytes(
        userId,
        generation,
        identity.privatePkcs8,
        encryption.privatePkcs8,
        VENDOR_SEED,
      );
      await expect(restoreAccountBundle({ userId: ME, bundle, session: currentSession() })).rejects.toMatchObject({
        code: "stale_account_key",
      });
      expect(rpcVoid).not.toHaveBeenCalled();
      expect(await loadAccount(ME)).toBeNull();
    }
  });

  it("retains restored keys when keyring sync fails and retries without registering again", async () => {
    const keys = await makeKeys();
    useKeyStore.getState().setUserId(ME);
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys })] });
    const bundle = accountBundleBytes(ME, 1, keys.identity.privatePkcs8, keys.encryption.privatePkcs8, VENDOR_SEED);
    await expect(restoreAccountBundle({ userId: ME, bundle, session: currentSession() })).rejects.toThrow();
    expect((await loadAccount(ME))?.generation).toBe(1);
    expect(useKeyStore.getState().status).toBe("needs_unlock");
    respondWith({ get_my_keyring_state: () => ({ groups: [], wraps: [], pending: [], epochs: [] }) });
    await unlockAccountKeys(ME);
    await loadGroupKeys();
    expect(useKeyStore.getState().status).toBe("ready");
    expect(rpcVoid).toHaveBeenCalledExactlyOnceWith("register_device", { p_label: deviceLabel(navigator.userAgent) });
  });

  it("becomes ready from the local keystore without touching the network", async () => {
    const keys = await makeKeys();
    await saveAccountBundle({
      userId: ME,
      generation: 3,
      bundle: accountBundleBytes(ME, 3, keys.identity.privatePkcs8, keys.encryption.privatePkcs8, VENDOR_SEED),
    });

    await unlockAccountKeys(ME);

    expect(useKeyStore.getState().status).toBe("ready");
    expect(useKeyStore.getState().account?.generation).toBe(3);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("declines an ensure whose session belongs to another user and leaves the key store untouched", async () => {
    const mine = await makeKeys();
    await saveAccountBundle({
      userId: ME,
      generation: 1,
      bundle: accountBundleBytes(ME, 1, mine.identity.privatePkcs8, mine.encryption.privatePkcs8, VENDOR_SEED),
    });
    authState.sessionUserId = OTHER;
    await unlockAccountKeys(ME);
    expect(useKeyStore.getState().status).toBe("unknown");
    expect(useKeyStore.getState().userId).toBeNull();
    expect(useKeyStore.getState().account).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("declines an ensure when no session is present", async () => {
    authState.sessionUserId = null;
    await unlockAccountKeys(ME);
    expect(useKeyStore.getState().status).toBe("unknown");
    expect(useKeyStore.getState().userId).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("shares one key check between concurrent callers, so a first device registers once", async () => {
    respondWith({
      get_account_keys: () => [],
      register_account_keys: () => ({ generation: 1, deviceId: DEVICE_ID }),
    });

    await Promise.all([unlockAccountKeys(ME), unlockAccountKeys(ME)]);

    const registrations = vi.mocked(rpc).mock.calls.filter((call) => call[0] === "register_account_keys");
    expect(registrations).toHaveLength(1);
    expect(useKeyStore.getState().status).toBe("ready");
  });

  it("stages a successor that keeps the vendor data key and replaces the self-data key", async () => {
    const keys = await makeKeys();
    await saveAccountBundle({
      userId: ME,
      generation: 1,
      bundle: accountBundleBytes(ME, 1, keys.identity.privatePkcs8, keys.encryption.privatePkcs8, VENDOR_SEED),
    });
    respondWith({
      get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys })],
      get_my_keyring_state: () => ({ groups: [], wraps: [], pending: [], epochs: [] }),
    });
    await unlockAccountKeys(ME);
    const current = useKeyStore.getState().account!;
    const vendorSealed = await aeadSeal(current.vendorDataKey, utf8("vendor seal"), utf8("vendor"));
    const selfSealed = await aeadSeal(current.selfDataKey, utf8("self seal"), utf8("self"));

    await stageDeviceHandover({ userId: ME, deviceId: DEVICE_ID, session: currentSession() });
    const successor = await validateAccountBundle((await loadPendingDeviceHandover(ME))!.successorBundle);

    expect(successor.generation).toBe(2);
    expect(await aeadOpen(successor.vendorDataKey, vendorSealed, utf8("vendor"))).toEqual(utf8("vendor seal"));
    await expect(aeadOpen(successor.selfDataKey, selfSealed, utf8("self"))).rejects.toMatchObject({
      code: "decrypt_failed",
    });
  });

  it("gives a minted generation its own vendor data seed, so the previous vendor key cannot open its seals", async () => {
    respondWith({
      get_account_keys: () => [],
      register_account_keys: () => ({ generation: 1, deviceId: DEVICE_ID }),
    });
    await unlockAccountKeys(ME);
    const first = useKeyStore.getState().account!;
    const sealed = await aeadSeal(first.vendorDataKey, utf8("vendor seal"), utf8("vendor"));

    await wipeKeystore(ME);
    useKeyStore.getState().reset();
    respondWith({
      get_account_keys: () => [],
      register_account_keys: () => ({ generation: 1, deviceId: DEVICE_ID }),
    });
    await unlockAccountKeys(ME);
    const minted = useKeyStore.getState().account!;

    await expect(aeadOpen(minted.vendorDataKey, sealed, utf8("vendor"))).rejects.toMatchObject({
      code: "decrypt_failed",
    });
  });

  it("lets a write on a cold load wait for the session's keys instead of failing", async () => {
    const mine = await makeKeys();
    await saveAccountBundle({
      userId: ME,
      generation: 1,
      bundle: accountBundleBytes(ME, 1, mine.identity.privatePkcs8, mine.encryption.privatePkcs8, VENDOR_SEED),
    });
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })] });

    const pending = await newGroupKeyring({ groupId: G1, memberIds: [] });

    expect(pending.wraps.map((wrap) => wrap.recipientId)).toEqual([ME]);
    expect(useKeyStore.getState().status).toBe("ready");
  });

  it("refuses a write with account_locked when this device cannot open the account", async () => {
    const mine = await makeKeys();
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })] });

    await expect(newGroupKeyring({ groupId: G1, memberIds: [] })).rejects.toMatchObject({
      code: "account_locked",
    });
    expect(useKeyStore.getState().status).toBe("needs_unlock");
  });

  it("never wraps with another account's keys left in memory", async () => {
    const mine = await makeKeys();
    const theirs = await makeKeys();
    await saveAccountBundle({
      userId: OTHER,
      generation: 1,
      bundle: accountBundleBytes(
        OTHER,
        1,
        theirs.identity.privatePkcs8,
        theirs.encryption.privatePkcs8,
        new Uint8Array(32).fill(9),
      ),
    });
    const stale = await loadAccount(OTHER);
    if (!stale) throw new Error("expected the other account to load");
    useKeyStore.getState().setAccount(stale);
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })] });

    await expect(newGroupKeyring({ groupId: G1, memberIds: [] })).rejects.toMatchObject({
      code: "account_locked",
    });
    expect(useKeyStore.getState().account).toBeNull();
  });

  it("reports unsupported when the device cannot do E2EE", async () => {
    vi.mocked(detectE2eeSupport).mockResolvedValueOnce({
      ok: false,
      failures: [{ reason: "indexeddb", detail: "timeout 2000ms" }],
    });

    await unlockAccountKeys(ME);

    expect(useKeyStore.getState().status).toBe("unsupported");
    expect(useKeyStore.getState().supportFailures).toEqual([{ reason: "indexeddb", detail: "timeout 2000ms" }]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("withholds the held account while a staged handover is unresolved, then completes it once the directory answers", async () => {
    await useLocalAccount();
    const successor = await stageHandover();
    let directoryReads = 0;
    respondWith({
      get_account_keys: () => {
        directoryReads += 1;
        if (directoryReads === 1) throw new RequestError("network");
        return [keyRow({ userId: ME, generation: 2, keys: successor })];
      },
      get_my_keyring_state: () => ({ groups: [], wraps: [], pending: [], epochs: [] }),
    });

    await expect(unlockAccountKeys(ME)).rejects.toMatchObject({ code: "network" });

    expect(useKeyStore.getState()).toMatchObject({ status: "unknown", account: null });
    await expect(loadPendingDeviceHandover(ME)).resolves.not.toBeNull();

    await unlockAccountKeys(ME);

    expect(useKeyStore.getState()).toMatchObject({ status: "ready", account: { generation: 2 } });
    await expect(loadPendingDeviceHandover(ME)).resolves.toBeNull();
  });

  it("keeps a staged handover when the refresh fails before any local account exists", async () => {
    await stageHandover();
    respondWith({
      get_account_keys: () => {
        throw new RequestError("network");
      },
    });

    await expect(unlockAccountKeys(ME)).rejects.toMatchObject({ code: "network" });
    await expect(loadPendingDeviceHandover(ME)).resolves.not.toBeNull();
  });

  it("keeps a staged handover when the account refresh response is malformed", async () => {
    await useLocalAccount();
    await stageHandover();
    respondWith({ get_account_keys: () => "not rows" });

    await expect(unlockAccountKeys(ME)).rejects.toMatchObject({ code: "invalid_wire" });
    await expect(loadPendingDeviceHandover(ME)).resolves.not.toBeNull();
  });
});
