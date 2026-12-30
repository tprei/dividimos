import { asBufferSource, encodeFields, fromBase64Url, utf8 } from "@/shared/kernel/bytes";
import { hkdfSha256 } from "@/keys/infrastructure/hash";
import { x25519Pkcs8FromScalar } from "@/keys/infrastructure/key-wrapping";
import { ed25519Pkcs8FromScalar, type KeyPairBytes } from "@/keys/infrastructure/signing";

export type TestActorKeys = { identity: KeyPairBytes; encryption: KeyPairBytes };

type ActorCurve = "Ed25519" | "X25519";

export async function testActorKeyPair(curve: ActorCurve, scalar: Uint8Array): Promise<KeyPairBytes> {
  const privatePkcs8 = curve === "Ed25519" ? ed25519Pkcs8FromScalar(scalar) : x25519Pkcs8FromScalar(scalar);
  const key = await crypto.subtle.importKey("pkcs8", asBufferSource(privatePkcs8), curve, true, [
    curve === "Ed25519" ? "sign" : "deriveBits",
  ]);
  const { x } = await crypto.subtle.exportKey("jwk", key);
  if (typeof x !== "string") throw new Error(`Missing ${curve} public key`);
  const publicRaw = fromBase64Url(x);
  if (publicRaw.length !== 32) throw new Error(`Invalid ${curve} public key length`);
  return { privatePkcs8, publicRaw };
}

export async function deriveTestActorKeys(seed: Uint8Array, userId: string): Promise<TestActorKeys> {
  const salt = utf8(userId);
  const derive = async (curve: ActorCurve): Promise<KeyPairBytes> =>
    testActorKeyPair(
      curve,
      await hkdfSha256({
        ikm: seed,
        salt,
        info: utf8(`dividimos/test-actor/${curve.toLowerCase()}/v1`),
        length: 32,
      }),
    );
  const [identity, encryption] = await Promise.all([derive("Ed25519"), derive("X25519")]);
  return { identity, encryption };
}

export async function deriveTestActorGenerationKeys(input: {
  seed: Uint8Array;
  userId: string;
  generation: number;
}): Promise<TestActorKeys> {
  const { seed, userId, generation } = input;
  const attemptSeed =
    generation === 1
      ? seed
      : await hkdfSha256({
          ikm: seed,
          salt: encodeFields("test-actor-generation", [userId, generation]),
          info: utf8("dividimos/test-actor/generation/v1"),
          length: 32,
        });
  return deriveTestActorKeys(attemptSeed, userId);
}
