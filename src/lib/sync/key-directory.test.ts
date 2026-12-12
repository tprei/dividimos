import { authState, respondWith, resetKeysTest, useLocalAccount } from "./keys-test-support";
import { beforeEach, describe, expect, it } from "vitest";
import { equalBytes, toPgBytea } from "@/lib/e2ee/bytes";
import { importSigningKey, sign } from "@/lib/e2ee/identity";
import { endorsementMessage } from "@/lib/e2ee/labels";
import { advancePin, getPin } from "@/lib/e2ee/keystore";
import { advanceAuthGeneration, rpc } from "@/lib/sync/client";
import { useKeyStore } from "@/stores/key-store";
import { G1, G2, keyRow, makeKeys, ME, OTHER } from "./keys-test-fixtures";
import { identitiesFor, rememberContactKey } from "./key-directory";
import { keyringWrapsForMembers, newGroupKeyring } from "./keyring-rotation";

describe("keys", () => {
  beforeEach(resetKeysTest);

  it("pins the active generation on first contact (TOFU)", async () => {
    await useLocalAccount();
    const theirs = await makeKeys();
    respondWith({
      get_account_keys: () => [keyRow({ userId: OTHER, generation: 1, keys: theirs })],
    });

    const view = (await identitiesFor([OTHER])).get(OTHER)!;

    expect(view.trusted?.generation).toBe(1);
    expect(equalBytes(view.trusted!.identityPublicRaw, theirs.identity.publicRaw)).toBe(true);
    expect(equalBytes(view.trusted!.encryptionPublicRaw, theirs.encryption.publicRaw)).toBe(true);
    expect(view.newerUntrusted).toBeNull();
    const pin = await getPin(ME, OTHER);
    expect(pin?.generation).toBe(1);
    expect(equalBytes(pin!.identityPublicRaw, theirs.identity.publicRaw)).toBe(true);
  });

  it("adopts an endorsed upgrade and moves the pin silently", async () => {
    await useLocalAccount();
    const gen1 = await makeKeys();
    const gen2 = await makeKeys();
    await advancePin(ME, { userId: OTHER, generation: 1, identityPublicRaw: gen1.identity.publicRaw });
    const endorsement = await sign(
      await importSigningKey(gen1.identity.privatePkcs8),
      endorsementMessage(OTHER, 2, gen2.identity.publicRaw, gen2.encryption.publicRaw),
    );
    respondWith({
      get_account_keys: () => [
        keyRow({ userId: OTHER, generation: 1, keys: gen1, superseded: true }),
        keyRow({ userId: OTHER, generation: 2, keys: gen2, endorsement }),
      ],
    });

    const view = (await identitiesFor([OTHER])).get(OTHER)!;

    expect(view.trusted?.generation).toBe(2);
    expect(view.newerUntrusted).toBeNull();
    const pin = await getPin(ME, OTHER);
    expect(pin?.generation).toBe(2);
    expect(equalBytes(pin!.identityPublicRaw, gen2.identity.publicRaw)).toBe(true);
  });

  it("keeps the pin and reports an unendorsed newer generation", async () => {
    await useLocalAccount();
    const gen1 = await makeKeys();
    const gen2 = await makeKeys();
    await advancePin(ME, { userId: OTHER, generation: 1, identityPublicRaw: gen1.identity.publicRaw });
    respondWith({
      get_account_keys: () => [
        keyRow({ userId: OTHER, generation: 1, keys: gen1, superseded: true }),
        keyRow({ userId: OTHER, generation: 2, keys: gen2 }),
      ],
    });

    const view = (await identitiesFor([OTHER])).get(OTHER)!;

    expect(view.trusted?.generation).toBe(1);
    expect(view.newerUntrusted).toEqual({ generation: 2, unendorsed: true });
    expect((await getPin(ME, OTHER))?.generation).toBe(1);
  });

  it("leaves an unendorsed newer member out of the wraps and wraps the actor locally", async () => {
    await useLocalAccount();
    const gen1 = await makeKeys();
    const gen2 = await makeKeys();
    await advancePin(ME, { userId: OTHER, generation: 1, identityPublicRaw: gen1.identity.publicRaw });
    respondWith({
      get_account_keys: () => [
        keyRow({ userId: OTHER, generation: 1, keys: gen1, superseded: true }),
        keyRow({ userId: OTHER, generation: 2, keys: gen2 }),
      ],
    });

    const wraps = await keyringWrapsForMembers({
      account: useKeyStore.getState().account!,
      groupId: G1,
      epoch: 2,
      raw: new Uint8Array(32),
      memberIds: [ME, OTHER],
    });

    expect(wraps).toEqual([expect.objectContaining({ epoch: 2, recipientId: ME, recipientGeneration: 1 })]);
    expect(rpc).toHaveBeenCalledWith("get_account_keys", { p_user_ids: [OTHER] }, expect.any(Function));
  });

  it("trusts nothing when the server swaps the pinned generation's key, and refuses to wrap for it", async () => {
    await useLocalAccount();
    const pinned = await makeKeys();
    const substitute = await makeKeys();
    await advancePin(ME, { userId: OTHER, generation: 1, identityPublicRaw: pinned.identity.publicRaw });
    respondWith({
      get_account_keys: () => [keyRow({ userId: OTHER, generation: 1, keys: substitute })],
    });

    const view = (await identitiesFor([OTHER])).get(OTHER)!;

    expect(view.trusted).toBeNull();
    expect(view.newerUntrusted).toEqual({ generation: 1, unendorsed: true });
    expect(equalBytes((await getPin(ME, OTHER))!.identityPublicRaw, pinned.identity.publicRaw)).toBe(true);
    expect(useKeyStore.getState().changedIdentities[OTHER]).toEqual({ generation: 1, endorsed: false });
    await expect(
      keyringWrapsForMembers({
        account: useKeyStore.getState().account!,
        groupId: G1,
        epoch: 1,
        raw: new Uint8Array(32),
        memberIds: [OTHER],
      }),
    ).rejects.toMatchObject({ code: "identity_changed" });
  });

  it("rejects an endorsement signed by someone else", async () => {
    await useLocalAccount();
    const gen1 = await makeKeys();
    const gen2 = await makeKeys();
    const attacker = await makeKeys();
    await advancePin(ME, { userId: OTHER, generation: 1, identityPublicRaw: gen1.identity.publicRaw });
    const forged = await sign(
      await importSigningKey(attacker.identity.privatePkcs8),
      endorsementMessage(OTHER, 2, gen2.identity.publicRaw, gen2.encryption.publicRaw),
    );
    respondWith({
      get_account_keys: () => [
        keyRow({ userId: OTHER, generation: 1, keys: gen1, superseded: true }),
        keyRow({ userId: OTHER, generation: 2, keys: gen2, endorsement: forged }),
      ],
    });

    const view = (await identitiesFor([OTHER])).get(OTHER)!;

    expect(view.trusted?.generation).toBe(1);
    expect(view.newerUntrusted).toEqual({ generation: 2, unendorsed: false });
    expect((await getPin(ME, OTHER))?.generation).toBe(1);
    await expect(
      keyringWrapsForMembers({
        account: useKeyStore.getState().account!,
        groupId: G1,
        epoch: 1,
        raw: new Uint8Array(32),
        memberIds: [OTHER],
      }),
    ).rejects.toMatchObject({ code: "identity_changed", memberId: OTHER });
  });

  it("wraps for a new contact through the key their handle lookup returned, within one session", async () => {
    const mine = await useLocalAccount();
    const theirs = await makeKeys();
    const key = {
      generation: 2,
      identityPublicKey: toPgBytea(theirs.identity.publicRaw),
      encryptionPublicKey: toPgBytea(theirs.encryption.publicRaw),
      endorsement: null,
    };
    const lookupStartedAt = authState.generation;
    rememberContactKey(OTHER, key, lookupStartedAt);
    respondWith({ get_account_keys: () => [keyRow({ userId: ME, generation: 1, keys: mine })] });

    const pending = await newGroupKeyring({ groupId: G1, memberIds: [OTHER] });
    expect(pending.wraps.map((wrap) => [wrap.recipientId, wrap.recipientGeneration])).toEqual([
      [ME, 1],
      [OTHER, 2],
    ]);

    advanceAuthGeneration();
    rememberContactKey(OTHER, key, lookupStartedAt);
    await expect(newGroupKeyring({ groupId: G2, memberIds: [OTHER] })).rejects.toMatchObject({
      code: "recipient_has_no_keys",
    });
  });
});
