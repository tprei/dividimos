import {
  APPROVAL_STORE,
  Bytes,
  deleteRow,
  parseOwnedRecord,
  writeRow,
  runExclusive,
  requireOwnerId,
  readValue,
  deviceKey,
  connect,
  type StoredApproval,
} from "@/keys/infrastructure/key-database";
import { WireString } from "@/shared/kernel/wire";
import * as z from "zod/mini";
import { aeadSeal, aeadOpen } from "@/keys/infrastructure/encryption";
import { encodeFields, concatBytes } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";

const ApprovalRecord = z.object({
  userId: WireString,
  requestId: WireString,
  expiresAt: WireString,
  ephemeralPublicRaw: Bytes.check(z.refine((value) => value.length === 32)),
  sealed: Bytes,
});

const ApprovalExpiry = z.object({ expiresAt: WireString });
export type PendingDeviceApproval = {
  userId: string;
  requestId: string;
  expiresAt: string;
  ephemeralPublicRaw: Uint8Array;
  requesterNonce: Uint8Array;
  requesterPkcs8: Uint8Array;
};

function approvalAad(input: Pick<StoredApproval, "userId" | "requestId" | "expiresAt">): Uint8Array {
  return encodeFields("keystore-device-approval", [input.userId, input.requestId, input.expiresAt]);
}

export function savePendingDeviceApproval(input: PendingDeviceApproval): Promise<void> {
  return runExclusive(input.userId, async () => {
    const { userId, requestId, expiresAt, ephemeralPublicRaw, requesterNonce, requesterPkcs8 } = input;
    requireOwnerId(userId);
    if (
      requestId === "" ||
      !Number.isFinite(Date.parse(expiresAt)) ||
      ephemeralPublicRaw.length !== 32 ||
      requesterNonce.length !== 32 ||
      requesterPkcs8.length === 0
    ) {
      throw new CryptoError("malformed", "device approval request is incomplete");
    }
    const record = { userId, requestId, expiresAt };
    const database = await connect(userId);
    const sealed = await aeadSeal(
      await deviceKey(userId),
      concatBytes(requesterNonce, requesterPkcs8),
      approvalAad(record),
    );
    await writeRow(database, APPROVAL_STORE, { ...record, ephemeralPublicRaw, sealed });
  });
}

export function loadPendingDeviceApproval(userId: string): Promise<PendingDeviceApproval | null> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    const database = await connect(userId);
    const stored = await readValue(database, APPROVAL_STORE, userId);
    if (stored === undefined) return null;
    const { requestId, expiresAt, ephemeralPublicRaw, sealed } = parseOwnedRecord(
      ApprovalRecord,
      stored,
      userId,
      "device approval",
    );
    const record = { userId, requestId, expiresAt };
    const plain = await aeadOpen(await deviceKey(userId), sealed, approvalAad(record));
    if (plain.length <= 32) throw new CryptoError("malformed", "device approval record is truncated");
    return {
      ...record,
      ephemeralPublicRaw,
      requesterNonce: plain.slice(0, 32),
      requesterPkcs8: plain.slice(32),
    };
  });
}

export function clearPendingDeviceApproval(userId: string): Promise<void> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    await deleteRow(await connect(userId), APPROVAL_STORE, userId);
  });
}

export function clearExpiredPendingDeviceApproval(userId: string, now: number): Promise<void> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    const database = await connect(userId);
    const stored = await readValue(database, APPROVAL_STORE, userId);
    if (stored === undefined) return;
    const expiry = ApprovalExpiry.safeParse(stored);
    if (expiry.success && Date.parse(expiry.data.expiresAt) > now) return;
    await deleteRow(database, APPROVAL_STORE, userId);
  });
}
