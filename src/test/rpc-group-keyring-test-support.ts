import { toPgBytea } from "@/shared/kernel/bytes";
import type { ActorPublicKey } from "@/test/e2ee-actor-keyring";
import { deriveTestActorGenerationKeys } from "@/test/e2ee-actor-keys";
import { rpcOk } from "@/test/e2ee-rpc-test-support";
import { authenticateAs, type TestUser } from "@/test/integration-helpers";

// Same seed as the integration actors, so generation keys registered here match theirs.
const actorSeed = new Uint8Array(32).fill(42);

export async function generationKey(user: TestUser, generation: number): Promise<ActorPublicKey> {
  const { encryption } = await deriveTestActorGenerationKeys({ seed: actorSeed, userId: user.id, generation });
  return { userId: user.id, generation, encryptionPublicRaw: encryption.publicRaw };
}

export async function registerGeneration(
  user: TestUser,
  generation: number,
  deviceLabel: string,
  endorsement: string | null = null,
): Promise<ActorPublicKey> {
  const { identity, encryption } = await deriveTestActorGenerationKeys({
    seed: actorSeed,
    userId: user.id,
    generation,
  });
  await rpcOk(authenticateAs(user), "register_account_keys", {
    p_identity_public_key: toPgBytea(identity.publicRaw),
    p_encryption_public_key: toPgBytea(encryption.publicRaw),
    p_endorsement: endorsement,
    p_device_label: deviceLabel,
  });
  return { userId: user.id, generation, encryptionPublicRaw: encryption.publicRaw };
}
