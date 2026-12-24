import type { StoredApproval } from "@/keys/infrastructure/key-database";
import {
  awaitTransaction,
  APPROVAL_STORE,
  Bytes,
  writeRow,
  runExclusive,
  requireOwnerId,
  readValue,
  deviceKey,
  connect,
} from "@/keys/infrastructure/key-database";
import { WireString } from "@/shared/kernel/wire";
import { z } from "zod/mini";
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

function deletePendingApproval(database: IDBDatabase, userId: string): Promise<void> {
  const transaction = database.transaction(APPROVAL_STORE, "readwrite");
  transaction.objectStore(APPROVAL_STORE).delete(userId);
  return awaitTransaction(transaction);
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
    const row = ApprovalRecord.safeParse(stored);
    if (!row.success) {
      throw new CryptoError("malformed", "device approval record is malformed");
    }
    if (row.data.userId !== userId) {
      throw new CryptoError("malformed", "device approval record does not match its key");
    }
    const record = { userId, requestId: row.data.requestId, expiresAt: row.data.expiresAt };
    const plain = await aeadOpen(await deviceKey(userId), row.data.sealed, approvalAad(record));
    if (plain.length <= 32) throw new CryptoError("malformed", "device approval record is truncated");
    return {
      ...record,
      ephemeralPublicRaw: row.data.ephemeralPublicRaw,
      requesterNonce: plain.slice(0, 32),
      requesterPkcs8: plain.slice(32),
    };
  });
}

export function clearPendingDeviceApproval(userId: string): Promise<void> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    await deletePendingApproval(await connect(userId), userId);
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
    await deletePendingApproval(database, userId);
  });
}
