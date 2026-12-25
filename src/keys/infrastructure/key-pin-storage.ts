import {
  awaitTransaction,
  Bytes,
  writeValue,
  VERIFICATION_STORE,
  runExclusive,
  requirePositiveInteger,
  requireOwnerId,
  readValue,
  PINS_STORE,
  connect,
} from "@/keys/infrastructure/key-database";
import { JsNumber } from "@/shared/kernel/storage-wire";
import { WireString } from "@/shared/kernel/wire";
import * as z from "zod/mini";
import { equalBytes } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";

const PinRecordSchema = z.object({
  userId: WireString,
  generation: JsNumber,
  identityPublicRaw: Bytes,
});

export type StoredPin = { userId: string; generation: number; identityPublicRaw: Uint8Array };
export type StoredVerificationPin = { userId: string; generation: number; identityPublicRaw: Uint8Array };

export type PinRecord = Omit<StoredPin, "userId">;

function parsePin(userId: string, stored: unknown): PinRecord | null {
  if (stored === undefined) return null;
  const row = PinRecordSchema.safeParse(stored);
  if (!row.success) {
    throw new CryptoError("malformed", "pin record is malformed");
  }
  if (row.data.userId !== userId) {
    throw new CryptoError("malformed", "pin record does not match its key");
  }
  return { generation: row.data.generation, identityPublicRaw: row.data.identityPublicRaw };
}

export function getPin(ownerId: string, userId: string): Promise<PinRecord | null> {
  return runExclusive(ownerId, async () => {
    requireOwnerId(ownerId);
    const database = await connect(ownerId);
    return parsePin(userId, await readValue(database, PINS_STORE, userId));
  });
}

export type PinAdvance = "advanced" | "unchanged" | "refused";

export function advancePin(ownerId: string, input: StoredPin): Promise<PinAdvance> {
  return runExclusive(ownerId, async () => {
    const { userId, generation, identityPublicRaw } = input;
    requireOwnerId(ownerId);
    requirePositiveInteger(generation, "pin generation");
    if (!(identityPublicRaw instanceof Uint8Array) || identityPublicRaw.length !== 32) {
      throw new CryptoError("malformed", "pin identity key must be 32 bytes");
    }
    const database = await connect(ownerId);
    const transaction = database.transaction([PINS_STORE, VERIFICATION_STORE], "readwrite");
    const pins = transaction.objectStore(PINS_STORE);
    const request = pins.get(userId);
    const decision = Promise.withResolvers<PinAdvance>();
    request.onsuccess = () => {
      let pin: PinRecord | null;
      try {
        pin = parsePin(userId, request.result);
      } catch (error) {
        decision.reject(error);
        return;
      }
      if (pin && generation <= pin.generation) {
        const matches = generation === pin.generation && equalBytes(pin.identityPublicRaw, identityPublicRaw);
        decision.resolve(matches ? "unchanged" : "refused");
        return;
      }
      const row = { userId, generation, identityPublicRaw };
      pins.put(row);
      transaction.objectStore(VERIFICATION_STORE).put(row, verificationPinId(userId, generation));
      decision.resolve("advanced");
    };
    const [result] = await Promise.all([decision.promise, awaitTransaction(transaction)]);
    return result;
  });
}

function verificationPinId(userId: string, generation: number): string {
  return `${userId}:${generation}`;
}

export function getVerificationPin(
  ownerId: string,
  userId: string,
  generation: number,
): Promise<StoredVerificationPin | null> {
  return runExclusive(ownerId, async () => {
    requireOwnerId(ownerId);
    const database = await connect(ownerId);
    const stored = await readValue(database, VERIFICATION_STORE, verificationPinId(userId, generation));
    if (stored === undefined) return null;
    const row = PinRecordSchema.safeParse(stored);
    if (!row.success) {
      throw new CryptoError("malformed", "verification pin record is malformed");
    }
    if (row.data.userId !== userId || row.data.generation !== generation) {
      throw new CryptoError("malformed", "verification pin record does not match its key");
    }
    return { userId, generation, identityPublicRaw: row.data.identityPublicRaw };
  });
}

export function setVerificationPin(
  ownerId: string,
  input: {
    userId: string;
    generation: number;
    identityPublicRaw: Uint8Array;
  },
): Promise<void> {
  return runExclusive(ownerId, async () => {
    requireOwnerId(ownerId);
    requirePositiveInteger(input.generation, "verification pin generation");
    if (!(input.identityPublicRaw instanceof Uint8Array) || input.identityPublicRaw.length !== 32) {
      throw new CryptoError("malformed", "verification pin identity key must be 32 bytes");
    }
    const database = await connect(ownerId);
    const row: StoredVerificationPin = {
      userId: input.userId,
      generation: input.generation,
      identityPublicRaw: input.identityPublicRaw,
    };
    await writeValue(database, VERIFICATION_STORE, verificationPinId(input.userId, input.generation), row);
  });
}
