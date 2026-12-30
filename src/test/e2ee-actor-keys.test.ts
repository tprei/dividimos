import { describe, expect, it } from "vitest";
import { fromPgBytea, toHex } from "@/shared/kernel/bytes";
import { deriveTestActorGenerationKeys, deriveTestActorKeys, testActorKeyPair } from "./e2ee-actor-keys";

const SEED = new Uint8Array(32).fill(42);
const ALICE = "11111111-1111-4111-8111-111111111111";
const BRUNO = "22222222-2222-4222-8222-222222222222";

describe("test actor keys", () => {
  it.each([
    [
      "Ed25519",
      "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
      "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
    ],
    [
      "X25519",
      "77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a",
      "8520f0098930a754748b7ddcb43ef75a0dbf3a0d26381af4eba4a98eaa9b4e6a",
    ],
  ] as const)("recovers the RFC %s public key", async (curve, scalar, publicKey) => {
    const pair = await testActorKeyPair(curve, fromPgBytea(`\\x${scalar}`));
    expect(toHex(pair.publicRaw)).toBe(publicKey);
  });

  it("is stable per actor and separates people and generations", async () => {
    const first = await deriveTestActorKeys(SEED, ALICE);
    const other = await deriveTestActorKeys(SEED, BRUNO);
    const secondInput = { seed: SEED, userId: ALICE, generation: 2 };
    const second = await deriveTestActorGenerationKeys(secondInput);
    expect(await deriveTestActorGenerationKeys({ ...secondInput, generation: 1 })).toEqual(first);
    expect(await deriveTestActorGenerationKeys(secondInput)).toEqual(second);
    for (const kind of ["identity", "encryption"] as const) {
      expect(first[kind].publicRaw).not.toEqual(other[kind].publicRaw);
      expect(first[kind].publicRaw).not.toEqual(second[kind].publicRaw);
    }
  });
});
