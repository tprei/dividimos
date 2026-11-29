import { encodeFields } from "./bytes";
import { sha256 } from "./hash";
import {
  DEVICE_APPROVAL_CODE_LABEL,
  DEVICE_APPROVAL_COMMIT_LABEL,
  SAFETY_CODE_LABEL,
} from "./labels";

const CODE_GROUP_SIZE = 3;

export async function safetyCode(input: {
  userA: string;
  identityA: Uint8Array;
  encryptionA: Uint8Array;
  userB: string;
  identityB: Uint8Array;
  encryptionB: Uint8Array;
}): Promise<string> {
  const first = { userId: input.userA, identity: input.identityA, encryption: input.encryptionA };
  const second = { userId: input.userB, identity: input.identityB, encryption: input.encryptionB };
  const [older, newer] = compareIdentityPair(first, second) <= 0 ? [first, second] : [second, first];
  const digest = await sha256(
    encodeFields(SAFETY_CODE_LABEL, [
      older.userId, older.identity, older.encryption,
      newer.userId, newer.identity, newer.encryption,
    ]),
  );
  return digitsInGroups(digest, 12);
}

export async function deviceApprovalCommitment(input: {
  userId: string;
  ephemeralPublicRaw: Uint8Array;
  requesterNonce: Uint8Array;
}): Promise<Uint8Array> {
  return sha256(
    encodeFields(DEVICE_APPROVAL_COMMIT_LABEL, [
      input.userId,
      input.ephemeralPublicRaw,
      input.requesterNonce,
    ]),
  );
}

export async function deviceApprovalCode(input: {
  userId: string;
  requestId: string;
  ephemeralPublicRaw: Uint8Array;
  requesterNonce: Uint8Array;
  approverNonce: Uint8Array;
}): Promise<string> {
  const digest = await sha256(
    encodeFields(DEVICE_APPROVAL_CODE_LABEL, [
      input.userId,
      input.requestId,
      input.ephemeralPublicRaw,
      input.requesterNonce,
      input.approverNonce,
    ]),
  );
  return digitsInGroups(digest, 6);
}

function compareIdentityPair(
  a: { userId: string; identity: Uint8Array },
  b: { userId: string; identity: Uint8Array },
): number {
  if (a.userId !== b.userId) return a.userId < b.userId ? -1 : 1;
  const shared = Math.min(a.identity.length, b.identity.length);
  for (let i = 0; i < shared; i += 1) {
    if (a.identity[i] !== b.identity[i]) return (a.identity[i] ?? 0) - (b.identity[i] ?? 0);
  }
  return a.identity.length - b.identity.length;
}

function digitsInGroups(digest: Uint8Array, digitCount: number): string {
  let value = BigInt(0);
  for (const byte of digest) value = (value << BigInt(8)) | BigInt(byte);
  const digits = (value % BigInt(10) ** BigInt(digitCount)).toString().padStart(digitCount, "0");
  const groups: string[] = [];
  for (let i = 0; i < digits.length; i += CODE_GROUP_SIZE) {
    groups.push(digits.slice(i, i + CODE_GROUP_SIZE));
  }
  return groups.join(" ");
}
