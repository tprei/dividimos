import type { StoredHandover } from "@/keys/infrastructure/key-database";
import {
  awaitTransaction,
  Bytes,
  writeRow,
  runExclusive,
  requirePositiveInteger,
  requireOwnerId,
  readValue,
  HANDOVER_STORE,
  deviceKey,
  connect,
} from "@/keys/infrastructure/key-database";
import { JsNumber } from "@/shared/kernel/storage-wire";
import { WireString } from "@/shared/kernel/wire";
import { z } from "zod/mini";
import { aeadSeal, aeadOpen } from "@/keys/infrastructure/encryption";
import { parseAccountBundle } from "@/keys/infrastructure/labels";
import { encodeFields } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";

const HandoverRecord = z.object({
  userId: WireString,
  deviceId: WireString,
  expectedGeneration: JsNumber,
  sealedBundle: Bytes,
});

export type PendingDeviceHandover = {
  userId: string;
  deviceId: string;
  expectedGeneration: number;
  successorBundle: Uint8Array;
};

function handoverAad(input: Omit<StoredHandover, "sealedBundle">): Uint8Array {
  return encodeFields("keystore-device-handover", [input.userId, input.deviceId, input.expectedGeneration]);
}

export function savePendingDeviceHandover(input: PendingDeviceHandover): Promise<void> {
  return runExclusive(input.userId, async () => {
    const { userId, deviceId, expectedGeneration, successorBundle } = input;
    requireOwnerId(userId);
    requirePositiveInteger(expectedGeneration, "expected generation");
    const parsed = parseAccountBundle(successorBundle);
    if (parsed.userId !== userId || parsed.generation !== expectedGeneration + 1) {
      throw new CryptoError("malformed", "successor bundle does not follow the expected generation");
    }
    const record = { userId, deviceId, expectedGeneration };
    const database = await connect(userId);
    const sealedBundle = await aeadSeal(
      await deviceKey(userId),
      successorBundle,
      handoverAad(record),
    );
    await writeRow(database, HANDOVER_STORE, { ...record, sealedBundle });
  });
}

export function loadPendingDeviceHandover(userId: string): Promise<PendingDeviceHandover | null> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    const database = await connect(userId);
    const stored = await readValue(database, HANDOVER_STORE, userId);
    if (stored === undefined) return null;
    const row = HandoverRecord.safeParse(stored);
    if (!row.success) {
      throw new CryptoError("malformed", "handover record is malformed");
    }
    if (row.data.userId !== userId) {
      throw new CryptoError("malformed", "handover record does not match its key");
    }
    const record = { userId, deviceId: row.data.deviceId, expectedGeneration: row.data.expectedGeneration };
    const successorBundle = await aeadOpen(await deviceKey(userId), row.data.sealedBundle, handoverAad(record));
    return { ...record, successorBundle };
  });
}

export function clearPendingDeviceHandover(userId: string): Promise<void> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    const database = await connect(userId);
    const transaction = database.transaction(HANDOVER_STORE, "readwrite");
    transaction.objectStore(HANDOVER_STORE).delete(userId);
    await awaitTransaction(transaction);
  });
}
