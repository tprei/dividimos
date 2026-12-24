import { describe, expect, it } from "vitest";
import { toHex } from "@/shared/kernel/bytes";
import { makeEpochProof, verifyEpochProof, type EpochProof, type EpochProofInput } from "./epoch-proof";
import { randomBytes } from "./hash";
import { generateIdentityKeyPair, importSigningKey } from "./signing";

const VECTOR_PKCS8 = new Uint8Array(
  Buffer.from(
    "302e020100300506032b6570042204209d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60",
    "hex",
  ),
);
const VECTOR_IDENTITY_PUBLIC = new Uint8Array(
  Buffer.from("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "hex"),
);

type Vector = {
  input: Omit<EpochProofInput, "raw" | "signingKey">;
  raw: Uint8Array;
  commitment: string;
  signature: string;
};

const VECTOR_A: Vector = {
  input: {
    groupId: "0b8f3c2e-6a1d-4f7e-9c52-8d4e1a6b3f70",
    epoch: 3,
    creatorId: "5e2c9a14-7d3b-4b8e-a0f6-1c9d7e2b4a58",
    creatorGeneration: 2,
  },
  raw: Uint8Array.from({ length: 32 }, (_, index) => index),
  commitment: "e7c56df90deb56b2c180117be6946f5c036a8ffe9a24030e0c629efedde5e2db",
  signature:
    "b54e01862d9cdbc251ab0f6e57dae5f879823ca157918af1ce1b09be0858c742e2014c885ffd27901597215d18cbf96470f48b801c04f6d9524bd8c208603b00",
};

const VECTOR_B: Vector = {
  input: {
    groupId: "f47ac10b-58cc-4372-a567-0e02b2c3d479",
    epoch: 2147483647,
    creatorId: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
    creatorGeneration: 1,
  },
  raw: new Uint8Array(32).fill(0xff),
  commitment: "64a5bf2e082f1b0ea3b4a6fb064187b66d38ebbfce9d217c5c758a818144a200",
  signature:
    "e01a1f17873aa72008b278eb3ee5cdf8d8b414361b5f66acbb575f7aa61b7f51cf2982b525990374e831bfc1ede88387db54126194c8a46357b42c9f1a4fc005",
};

const VECTORS: Array<[string, Vector]> = [
  ["A", VECTOR_A],
  ["B", VECTOR_B],
];

const FIELD_TAMPERS: Array<[string, Partial<EpochProof>]> = [
  ["group id", { groupId: "f47ac10b-58cc-4372-a567-0e02b2c3d479" }],
  ["epoch", { epoch: 4 }],
  ["creator id", { creatorId: "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d" }],
  ["creator generation", { creatorGeneration: 3 }],
];

const MALFORMED_INPUTS: Array<[string, Partial<EpochProofInput>]> = [
  ["a group id that is not a uuid", { groupId: "not-a-uuid" }],
  ["an uppercase group id", { groupId: "0B8F3C2E-6A1D-4F7E-9C52-8D4E1A6B3F70" }],
  ["an uppercase creator id", { creatorId: "5E2C9A14-7D3B-4B8E-A0F6-1C9D7E2B4A58" }],
  ["an epoch of zero", { epoch: 0 }],
  ["an epoch above the int4 range", { epoch: 2147483648 }],
  ["a creator generation of zero", { creatorGeneration: 0 }],
  ["a raw key of 31 bytes", { raw: new Uint8Array(31) }],
];

async function vectorProof(vector: Vector): Promise<EpochProof> {
  return makeEpochProof({
    ...vector.input,
    raw: vector.raw,
    signingKey: await importSigningKey(VECTOR_PKCS8),
  });
}

describe("makeEpochProof", () => {
  it.each(VECTORS)("matches known-answer vector %s", async (_name, vector) => {
    const proof = await vectorProof(vector);
    expect(proof).toMatchObject(vector.input);
    expect(toHex(proof.commitment)).toBe(vector.commitment);
    expect(toHex(proof.signature)).toBe(vector.signature);
  });

  it.each(MALFORMED_INPUTS)("rejects %s", async (_name, overrides) => {
    const signingKey = await importSigningKey(VECTOR_PKCS8);
    await expect(
      makeEpochProof({ ...VECTOR_A.input, raw: VECTOR_A.raw, signingKey, ...overrides }),
    ).rejects.toMatchObject({ code: "malformed" });
  });
});

describe("verifyEpochProof", () => {
  const verifyAgainstVectorA = (proof: EpochProof) =>
    verifyEpochProof({ proof, raw: VECTOR_A.raw, identityPublicRaw: VECTOR_IDENTITY_PUBLIC });

  it("accepts the known-answer proof", async () => {
    expect(await verifyAgainstVectorA(await vectorProof(VECTOR_A))).toBe(true);
  });

  it("accepts a proof signed by a generated identity key", async () => {
    const identity = await generateIdentityKeyPair();
    const raw = randomBytes(32);
    const proof = await makeEpochProof({
      ...VECTOR_B.input,
      raw,
      signingKey: await importSigningKey(identity.privatePkcs8),
    });
    expect(await verifyEpochProof({ proof, raw, identityPublicRaw: identity.publicRaw })).toBe(true);
  });

  it.each(FIELD_TAMPERS)("rejects a proof whose %s changed", async (_name, patch) => {
    const proof = await vectorProof(VECTOR_A);
    expect(await verifyAgainstVectorA({ ...proof, ...patch })).toBe(false);
  });

  it("rejects a commitment with one flipped bit", async () => {
    const proof = await vectorProof(VECTOR_A);
    const commitment = proof.commitment.map((byte, index) => (index === 0 ? byte ^ 0x01 : byte));
    expect(await verifyAgainstVectorA({ ...proof, commitment })).toBe(false);
  });

  it("rejects a signature with one flipped bit", async () => {
    const proof = await vectorProof(VECTOR_A);
    const signature = proof.signature.map((byte, index) => (index === 0 ? byte ^ 0x01 : byte));
    expect(await verifyAgainstVectorA({ ...proof, signature })).toBe(false);
  });

  it("rejects a commitment that is not 32 bytes", async () => {
    const proof = await vectorProof(VECTOR_A);
    expect(await verifyAgainstVectorA({ ...proof, commitment: proof.commitment.slice(0, 31) })).toBe(false);
  });

  it("rejects a signature that is not 64 bytes", async () => {
    const proof = await vectorProof(VECTOR_A);
    expect(await verifyAgainstVectorA({ ...proof, signature: proof.signature.slice(0, 63) })).toBe(false);
  });

  it("rejects a different epoch key", async () => {
    const proof = await vectorProof(VECTOR_A);
    expect(
      await verifyEpochProof({ proof, raw: new Uint8Array(32).fill(0xfe), identityPublicRaw: VECTOR_IDENTITY_PUBLIC }),
    ).toBe(false);
  });

  it("rejects a signature checked against another identity key", async () => {
    const other = await generateIdentityKeyPair();
    const proof = await vectorProof(VECTOR_A);
    expect(await verifyEpochProof({ proof, raw: VECTOR_A.raw, identityPublicRaw: other.publicRaw })).toBe(false);
  });
});
