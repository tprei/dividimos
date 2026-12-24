import {
  connect,
  readValue,
  EPOCHS_STORE,
  deviceKey,
  runExclusive,
  requireOwnerId,
  requirePositiveInteger,
  writeValue,
  readAllKeys,
} from "@/keys/infrastructure/key-database";
import { aeadOpen, aeadSeal } from "@/keys/infrastructure/encryption";
import { encodeFields, equalBytes } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";

export type StoredEpoch = Uint8Array;

function epochAad(groupId: string, epoch: number): Uint8Array {
  return encodeFields("keystore-epoch", [groupId, epoch]);
}

function epochRecordId(groupId: string, epoch: number): string {
  return `${groupId}:${epoch}`;
}

async function openSealedEpoch(ownerId: string, groupId: string, epoch: number): Promise<Uint8Array | null> {
  const database = await connect(ownerId);
  const stored: unknown = await readValue(database, EPOCHS_STORE, epochRecordId(groupId, epoch));
  if (stored === undefined) return null;
  if (!(stored instanceof Uint8Array)) {
    throw new CryptoError("malformed", "epoch record is not sealed bytes");
  }
  return aeadOpen(await deviceKey(ownerId), stored as StoredEpoch, epochAad(groupId, epoch));
}

export function saveEpochKey(input: {
  ownerId: string;
  groupId: string;
  epoch: number;
  raw: Uint8Array;
}): Promise<void> {
  return runExclusive(input.ownerId, async () => {
    requireOwnerId(input.ownerId);
    requirePositiveInteger(input.epoch, "epoch");
    if (!(input.raw instanceof Uint8Array)) {
      throw new CryptoError("malformed", "epoch key must be bytes");
    }
    const existing = await openSealedEpoch(input.ownerId, input.groupId, input.epoch);
    if (existing !== null && !equalBytes(existing, input.raw)) {
      throw new CryptoError("locked", "a different epoch key already exists for this group and epoch");
    }
    if (existing !== null) return;
    const database = await connect(input.ownerId);
    const sealed = await aeadSeal(
      await deviceKey(input.ownerId),
      input.raw,
      epochAad(input.groupId, input.epoch),
    );
    await writeValue(database, EPOCHS_STORE, epochRecordId(input.groupId, input.epoch), sealed);
  });
}

export function loadEpochKeyBytes(input: {
  ownerId: string;
  groupId: string;
  epoch: number;
}): Promise<Uint8Array | null> {
  return runExclusive(input.ownerId, async () => {
    requireOwnerId(input.ownerId);
    return openSealedEpoch(input.ownerId, input.groupId, input.epoch);
  });
}

export async function listEpochs(ownerId: string, groupId: string): Promise<number[]> {
  return runExclusive(ownerId, async () => {
    requireOwnerId(ownerId);
    const database = await connect(ownerId);
    const prefix = `${groupId}:`;
    const epochs: number[] = [];
    for (const key of await readAllKeys(database, EPOCHS_STORE)) {
      if (typeof key !== "string" || !key.startsWith(prefix)) continue;
      const epoch = Number(key.slice(prefix.length));
      if (!Number.isInteger(epoch) || epoch < 1) {
        throw new CryptoError("malformed", `epoch record key is malformed: ${key}`);
      }
      epochs.push(epoch);
    }
    return epochs.sort((a, b) => a - b);
  });
}
