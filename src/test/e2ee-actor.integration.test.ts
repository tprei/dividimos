import { describe, expect, it } from "vitest";
import { fromBase64Url, toPgBytea, utf8 } from "@/lib/e2ee/bytes";
import { sign, verifySignature } from "@/lib/e2ee/identity";
import { parseAccountBundle } from "@/lib/e2ee/labels";
import { decodeRegisteredKeys } from "@/lib/sync/ledger-wire";
import { deriveTestActorGenerationKeys } from "./e2ee-actor-keys";
import { actorRpcValue, openActorAccount, type ActorAccountOpenings } from "./e2ee-actor-rpc";
import { authenticateAs, createTestUser } from "./integration-helpers";
import { isIntegrationTestReady } from "./integration-setup";

const seed = new Uint8Array(32).fill(42);

describe.skipIf(!isIntegrationTestReady)("actor account", () => {
  it("registers its own public keys and opens the same identity without replacing it", async () => {
    const user = await createTestUser();
    const session = { userId: user.id, seed, client: authenticateAs(user) };
    const openings: ActorAccountOpenings = new Map();
    await expect(openActorAccount({ ...session, userId: crypto.randomUUID() }, openings))
      .rejects.toMatchObject({ code: "unauthenticated" });
    const [first, concurrent] = await Promise.all([
      openActorAccount(session, openings),
      openActorAccount(session, openings),
    ]);
    expect(concurrent).toBe(first);
    const reopened = await openActorAccount(session, openings);
    expect(reopened.bundle).toBe(first.bundle);
    expect(parseAccountBundle(fromBase64Url(first.bundle))).toMatchObject({ userId: user.id, generation: 1 });
    expect(reopened.signingKey.extractable).toBe(false);
    expect(reopened.decryptionKey.extractable).toBe(false);
    const message = utf8("Dividimos");
    expect(await verifySignature(first.identityPublicRaw, message, await sign(reopened.signingKey, message))).toBe(true);

    await expect(openActorAccount({ ...session, seed: new Uint8Array(32) }, openings))
      .rejects.toMatchObject({ code: "identity_changed" });
    expect((await openActorAccount(session, openings)).generation).toBe(1);
  });

  it("opens a deliberately registered second generation and refuses a stale request", async () => {
    const user = await createTestUser();
    const session = { userId: user.id, seed, client: authenticateAs(user) };
    const openings: ActorAccountOpenings = new Map();
    const first = await openActorAccount(session, openings);
    const { identity, encryption } = await deriveTestActorGenerationKeys({ ...session, generation: 2 });
    const registered = actorRpcValue(await session.client.rpc("register_account_keys", {
      p_identity_public_key: toPgBytea(identity.publicRaw),
      p_encryption_public_key: toPgBytea(encryption.publicRaw),
      p_device_label: "Navegador de teste",
    }), decodeRegisteredKeys);
    expect(registered.generation).toBe(2);
    await expect(openActorAccount({ ...session, generation: 1 }, openings))
      .rejects.toMatchObject({ code: "stale_account_key" });
    const second = await openActorAccount({ ...session, generation: 2 }, openings);
    expect(second.identityPublicRaw).not.toEqual(first.identityPublicRaw);
    expect(second.encryptionPublicRaw).not.toEqual(first.encryptionPublicRaw);
  });
});
