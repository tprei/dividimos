import { fail, ok, type Path } from "@/lib/wire";
import { arrayOf, exactKeys, id, int, isRecord, nullablePgBytea, nullableStr, pgBytea, str } from "@/lib/ledger/decode-expense";
import type { ValidationResult } from "@/lib/expense-money";
import type { WireIssue } from "@/types/ledger";

export type DirectoryKeyRow = {
  userId: string;
  generation: number;
  identityPublicKey: string;
  encryptionPublicKey: string;
  endorsement: string | null;
  createdAt: string;
  supersededAt: string | null;
};

const DIRECTORY_KEY_KEYS = [
  "userId",
  "generation",
  "identityPublicKey",
  "encryptionPublicKey",
  "endorsement",
  "createdAt",
  "supersededAt",
] as const;

function decodeDirectoryKeyRow(raw: unknown, path: Path): ValidationResult<DirectoryKeyRow, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, DIRECTORY_KEY_KEYS, path);
  if (!keys.ok) return keys;
  const userId = id(raw.userId, [...path, "userId"]);
  if (!userId.ok) return userId;
  const generation = int(raw.generation, [...path, "generation"]);
  if (!generation.ok) return generation;
  if (generation.value < 1) return fail([...path, "generation"]);
  const identityPublicKey = pgBytea(raw.identityPublicKey, [...path, "identityPublicKey"]);
  if (!identityPublicKey.ok) return identityPublicKey;
  const encryptionPublicKey = pgBytea(raw.encryptionPublicKey, [...path, "encryptionPublicKey"]);
  if (!encryptionPublicKey.ok) return encryptionPublicKey;
  const endorsement = nullablePgBytea(raw.endorsement, [...path, "endorsement"]);
  if (!endorsement.ok) return endorsement;
  const createdAt = str(raw.createdAt, [...path, "createdAt"]);
  if (!createdAt.ok) return createdAt;
  const supersededAt = nullableStr(raw.supersededAt, [...path, "supersededAt"]);
  if (!supersededAt.ok) return supersededAt;
  return ok({
    userId: userId.value,
    generation: generation.value,
    identityPublicKey: identityPublicKey.value,
    encryptionPublicKey: encryptionPublicKey.value,
    endorsement: endorsement.value,
    createdAt: createdAt.value,
    supersededAt: supersededAt.value,
  });
}

export function decodeDirectoryKeyRows(
  raw: unknown,
  path: Path = [],
): ValidationResult<DirectoryKeyRow[], WireIssue> {
  return arrayOf(raw, path, decodeDirectoryKeyRow);
}

export function decodeRegisteredKeys(
  raw: unknown,
  path: Path = [],
): ValidationResult<{ generation: number; deviceId: string }, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ["generation", "deviceId"], path);
  if (!keys.ok) return keys;
  const generation = int(raw.generation, [...path, "generation"]);
  if (!generation.ok) return generation;
  if (generation.value < 1) return fail([...path, "generation"]);
  const deviceId = id(raw.deviceId, [...path, "deviceId"]);
  if (!deviceId.ok) return deviceId;
  return ok({ generation: generation.value, deviceId: deviceId.value });
}
