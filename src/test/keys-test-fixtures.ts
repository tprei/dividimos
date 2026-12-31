import { toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { type EpochProof, makeEpochProof } from "@/keys/infrastructure/epoch-proof";
import { generateEncryptionKeyPair, hpkeSeal } from "@/keys/infrastructure/key-wrapping";
import { KEYRING_WRAP_INFO, keyringWrapAad } from "@/keys/infrastructure/labels";
import { generateIdentityKeyPair, importSigningKey, type KeyPairBytes } from "@/keys/infrastructure/signing";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const G1 = "33333333-3333-4333-8333-333333333333";
const G2 = "44444444-4444-4444-8444-444444444444";
const G3 = "66666666-6666-4666-8666-666666666666";
const DEVICE_ID = "55555555-5555-4555-8555-555555555555";
const VENDOR_SEED = new Uint8Array(32).fill(7);

type Generated = { identity: KeyPairBytes; encryption: KeyPairBytes };

async function makeKeys(): Promise<Generated> {
  const [identity, encryption] = await Promise.all([generateIdentityKeyPair(), generateEncryptionKeyPair()]);
  return { identity, encryption };
}

function keyRow(input: {
  userId: string;
  generation: number;
  keys: Generated;
  endorsement?: Uint8Array;
  superseded?: boolean;
}) {
  return {
    userId: input.userId,
    generation: input.generation,
    identityPublicKey: toPgBytea(input.keys.identity.publicRaw),
    encryptionPublicKey: toPgBytea(input.keys.encryption.publicRaw),
    endorsement: input.endorsement ? toPgBytea(input.endorsement) : null,
    createdAt: "2026-01-01T00:00:00.000Z",
    supersededAt: input.superseded ? "2026-01-02T00:00:00.000Z" : null,
  };
}

async function signedProofRow(
  signer: Generated,
  input: { groupId: string; epoch: number; creatorId: string; raw: Uint8Array },
) {
  const signingKey = await importSigningKey(signer.identity.privatePkcs8);
  const { commitment, signature, ...fields } = await makeEpochProof({ ...input, creatorGeneration: 1, signingKey });
  return { ...fields, commitment: toPgBytea(commitment), signature: toPgBytea(signature) };
}

async function wrapRow(
  recipient: Generated,
  { groupId, epoch, raw }: { groupId: string; epoch: number; raw: Uint8Array },
) {
  const sealed = await hpkeSeal({
    recipientPublicRaw: recipient.encryption.publicRaw,
    info: utf8(KEYRING_WRAP_INFO),
    aad: keyringWrapAad(groupId, epoch, ME, 1),
    plaintext: raw,
  });
  return { groupId, epoch, sealed: toPgBytea(sealed) };
}

function wireProofRow(proof: EpochProof) {
  const { commitment, signature, ...fields } = proof;
  return { ...fields, commitment: toPgBytea(commitment), signature: toPgBytea(signature) };
}

function keyringState({
  groupIds = [],
  currentEpoch = 1,
  rotationRequiredAt = null,
  ...rows
}: {
  groupIds?: string[];
  currentEpoch?: number;
  rotationRequiredAt?: string | null;
  wraps?: unknown[];
  pending?: unknown[];
  epochs?: unknown[];
} = {}) {
  const groups = groupIds.map((groupId) => ({ groupId, currentEpoch, rotationRequiredAt }));
  return { groups, wraps: [], pending: [], epochs: [], ...rows };
}

export {
  ME,
  OTHER,
  G1,
  G2,
  G3,
  DEVICE_ID,
  VENDOR_SEED,
  type Generated,
  makeKeys,
  keyRow,
  signedProofRow,
  wrapRow,
  wireProofRow,
  keyringState,
};
