import { equalBytes } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import { hmacSha256 } from "./hash";
import { sign, verifySignature } from "./signing";
import { epochCommitmentInput, epochCommitmentMessage } from "./labels";

export type EpochProof = {
  groupId: string;
  epoch: number;
  creatorId: string;
  creatorGeneration: number;
  commitment: Uint8Array;
  signature: Uint8Array;
};

export type EpochProofInput = {
  groupId: string;
  epoch: number;
  creatorId: string;
  creatorGeneration: number;
  raw: Uint8Array;
  signingKey: CryptoKey;
};

type ProofFields = Pick<EpochProof, "groupId" | "epoch" | "creatorId" | "creatorGeneration">;

const RAW_KEY_LENGTH = 32;
const COMMITMENT_LENGTH = 32;
const SIGNATURE_LENGTH = 64;
const MAX_INT4 = 2147483647;
// Lowercase only: the commitment hashes the exact id text, and Postgres returns uuids in lowercase.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function hasWellFormedFields(fields: ProofFields): boolean {
  if (!UUID_PATTERN.test(fields.groupId) || !UUID_PATTERN.test(fields.creatorId)) {
    return false;
  }
  return [fields.epoch, fields.creatorGeneration].every(
    (value) => Number.isSafeInteger(value) && value >= 1 && value <= MAX_INT4,
  );
}

export async function makeEpochProof(input: EpochProofInput): Promise<EpochProof> {
  if (!hasWellFormedFields(input) || input.raw.length !== RAW_KEY_LENGTH) {
    throw new CryptoError("malformed", "epoch proof input is malformed");
  }
  const { groupId, epoch, creatorId, creatorGeneration, raw, signingKey } = input;
  const commitment = await hmacSha256(raw, epochCommitmentInput(groupId, epoch));
  const signature = await sign(
    signingKey,
    epochCommitmentMessage({ groupId, epoch, creatorId, creatorGeneration, commitment }),
  );
  return { groupId, epoch, creatorId, creatorGeneration, commitment, signature };
}

export async function verifyEpochProof(input: {
  proof: EpochProof;
  raw: Uint8Array;
  identityPublicRaw: Uint8Array;
}): Promise<boolean> {
  const { proof, raw, identityPublicRaw } = input;
  if (
    !hasWellFormedFields(proof) ||
    proof.commitment.length !== COMMITMENT_LENGTH ||
    proof.signature.length !== SIGNATURE_LENGTH ||
    raw.length !== RAW_KEY_LENGTH
  ) {
    return false;
  }
  const { groupId, epoch, creatorId, creatorGeneration, commitment, signature } = proof;
  const expected = await hmacSha256(raw, epochCommitmentInput(groupId, epoch));
  if (!equalBytes(expected, commitment)) {
    return false;
  }
  return verifySignature(
    identityPublicRaw,
    epochCommitmentMessage({ groupId, epoch, creatorId, creatorGeneration, commitment }),
    signature,
  );
}
