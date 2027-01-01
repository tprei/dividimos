import {
  Bytes,
  deleteRow,
  parseOwnedRecord,
  writeRow,
  runExclusive,
  requirePositiveInteger,
  requireOwnerId,
  readValue,
  HANDOVER_STORE,
  deviceKey,
  connect,
  type StoredHandover,
} from "@/keys/infrastructure/key-database";
import { JsNumber } from "@/shared/kernel/storage-wire";
import { WireString } from "@/shared/kernel/wire";
import * as z from "zod/mini";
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
    const sealedBundle = await aeadSeal(await deviceKey(userId), successorBundle, handoverAad(record));
    await writeRow(database, HANDOVER_STORE, { ...record, sealedBundle });
  });
}

export function loadPendingDeviceHandover(userId: string): Promise<PendingDeviceHandover | null> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    const database = await connect(userId);
    const stored = await readValue(database, HANDOVER_STORE, userId);
    if (stored === undefined) return null;
    const { sealedBundle, ...record } = parseOwnedRecord(HandoverRecord, stored, userId, "handover");
    const successorBundle = await aeadOpen(await deviceKey(userId), sealedBundle, handoverAad(record));
    return { ...record, successorBundle };
  });
}

export function clearPendingDeviceHandover(userId: string): Promise<void> {
  return runExclusive(userId, async () => {
    requireOwnerId(userId);
    await deleteRow(await connect(userId), HANDOVER_STORE, userId);
  });
}
