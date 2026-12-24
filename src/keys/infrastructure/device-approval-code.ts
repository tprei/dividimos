import { encodeFields } from "@/shared/kernel/bytes";
import { sha256 } from "./hash";
import { DEVICE_APPROVAL_CODE_LABEL, DEVICE_APPROVAL_COMMIT_LABEL } from "./labels";

const CODE_GROUP_SIZE = 3;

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
