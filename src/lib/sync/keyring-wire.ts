import { fromPgBytea } from "@/lib/e2ee/bytes";
import type { EpochProof } from "@/lib/e2ee/epoch-proof";
import type { ValidationResult } from "@/lib/expense-money";
import { arrayOf, exactKeys, fail, id, int, isRecord, nullableInt, nullableStr, ok, oneOf, pgBytea, type Path } from "@/lib/ledger/decode-expense";
import type { WireIssue } from "@/types/ledger";

type PendingReshareEntry = { groupId: string; userId: string; generation: number };

type KeyringGroupState = { groupId: string; currentEpoch: number; rotationRequiredAt: string | null };

type KeyringWrapRow = { groupId: string; epoch: number; sealed: string };

type MyKeyringState = {
  groups: KeyringGroupState[];
  wraps: KeyringWrapRow[];
  pending: PendingReshareEntry[];
};

type GroupKeyringMember = { userId: string; status: "invited" | "accepted"; generation: number | null };

type GroupKeyringState = {
  currentEpoch: number | null;
  rotationRequiredAt: string | null;
  members: GroupKeyringMember[];
};

type MyGroupWrap = { epoch: number; sealed: string };


const KEYRING_GROUP_KEYS = ["groupId", "currentEpoch", "rotationRequiredAt"] as const;

const KEYRING_WRAP_KEYS = ["groupId", "epoch", "sealed"] as const;

const PENDING_RESHARE_KEYS = ["groupId", "userId", "generation"] as const;

const MY_KEYRING_STATE_KEYS = ["groups", "wraps", "pending"] as const;

const GROUP_KEYRING_STATE_KEYS = ["currentEpoch", "rotationRequiredAt", "members", "pending", "myWraps"] as const;

// Optional until every server emits epochs.
const KEYRING_STATE_OPTIONAL_KEYS = ["epochs"] as const;

const GROUP_KEYRING_MEMBER_KEYS = ["userId", "status", "generation"] as const;

const GROUP_KEYRING_MEMBER_STATUSES = ["invited", "accepted"] as const;

const MY_GROUP_WRAP_KEYS = ["epoch", "sealed"] as const;

const EPOCH_PROOF_KEYS = ["groupId", "epoch", "creatorId", "creatorGeneration", "commitment", "signature"] as const;

function decodeKeyringGroup(
  raw: unknown,
  path: Path = [],
): ValidationResult<KeyringGroupState, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, KEYRING_GROUP_KEYS, path);
  if (!keys.ok) return keys;
  const groupId = id(raw.groupId, [...path, "groupId"]);
  if (!groupId.ok) return groupId;
  const currentEpoch = int(raw.currentEpoch, [...path, "currentEpoch"]);
  if (!currentEpoch.ok) return currentEpoch;
  if (currentEpoch.value < 1) return fail([...path, "currentEpoch"]);
  const rotationRequiredAt = nullableStr(raw.rotationRequiredAt, [...path, "rotationRequiredAt"]);
  if (!rotationRequiredAt.ok) return rotationRequiredAt;
  return ok({
    groupId: groupId.value,
    currentEpoch: currentEpoch.value,
    rotationRequiredAt: rotationRequiredAt.value,
  });
}

function decodeKeyringWrap(
  raw: unknown,
  path: Path = [],
): ValidationResult<KeyringWrapRow, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, KEYRING_WRAP_KEYS, path);
  if (!keys.ok) return keys;
  const groupId = id(raw.groupId, [...path, "groupId"]);
  if (!groupId.ok) return groupId;
  const epoch = int(raw.epoch, [...path, "epoch"]);
  if (!epoch.ok) return epoch;
  if (epoch.value < 1) return fail([...path, "epoch"]);
  const sealed = pgBytea(raw.sealed, [...path, "sealed"]);
  if (!sealed.ok) return sealed;
  return ok({ groupId: groupId.value, epoch: epoch.value, sealed: sealed.value });
}

function decodePendingReshare(
  raw: unknown,
  path: Path = [],
): ValidationResult<PendingReshareEntry, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, PENDING_RESHARE_KEYS, path);
  if (!keys.ok) return keys;
  const groupId = id(raw.groupId, [...path, "groupId"]);
  if (!groupId.ok) return groupId;
  const userId = id(raw.userId, [...path, "userId"]);
  if (!userId.ok) return userId;
  const generation = int(raw.generation, [...path, "generation"]);
  if (!generation.ok) return generation;
  if (generation.value < 1) return fail([...path, "generation"]);
  return ok({ groupId: groupId.value, userId: userId.value, generation: generation.value });
}

export function decodeMyKeyringState(
  raw: unknown,
  path: Path = [],
): ValidationResult<MyKeyringState, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, MY_KEYRING_STATE_KEYS, path, KEYRING_STATE_OPTIONAL_KEYS);
  if (!keys.ok) return keys;
  const groups = arrayOf(raw.groups, [...path, "groups"], decodeKeyringGroup);
  if (!groups.ok) return groups;
  const wraps = arrayOf(raw.wraps, [...path, "wraps"], decodeKeyringWrap);
  if (!wraps.ok) return wraps;
  const pending = arrayOf(raw.pending, [...path, "pending"], decodePendingReshare);
  if (!pending.ok) return pending;
  if ("epochs" in raw) {
    const epochs = arrayOf(raw.epochs, [...path, "epochs"], decodeEpochProof);
    if (!epochs.ok) return epochs;
  }
  return ok({ groups: groups.value, wraps: wraps.value, pending: pending.value });
}

function decodeGroupKeyringMember(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupKeyringMember, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, GROUP_KEYRING_MEMBER_KEYS, path);
  if (!keys.ok) return keys;
  const userId = id(raw.userId, [...path, "userId"]);
  if (!userId.ok) return userId;
  const status = oneOf(raw.status, GROUP_KEYRING_MEMBER_STATUSES, [...path, "status"]);
  if (!status.ok) return status;
  const generation = nullableInt(raw.generation, [...path, "generation"]);
  if (!generation.ok) return generation;
  if (generation.value !== null && generation.value < 1) return fail([...path, "generation"]);
  return ok({ userId: userId.value, status: status.value, generation: generation.value });
}

function decodeMyGroupWrap(raw: unknown, path: Path = []): ValidationResult<MyGroupWrap, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, MY_GROUP_WRAP_KEYS, path);
  if (!keys.ok) return keys;
  const epoch = int(raw.epoch, [...path, "epoch"]);
  if (!epoch.ok) return epoch;
  if (epoch.value < 1) return fail([...path, "epoch"]);
  const sealed = pgBytea(raw.sealed, [...path, "sealed"]);
  if (!sealed.ok) return sealed;
  return ok({ epoch: epoch.value, sealed: sealed.value });
}

export function decodeGroupKeyringState(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupKeyringState, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, GROUP_KEYRING_STATE_KEYS, path, KEYRING_STATE_OPTIONAL_KEYS);
  if (!keys.ok) return keys;
  const currentEpoch = nullableInt(raw.currentEpoch, [...path, "currentEpoch"]);
  if (!currentEpoch.ok) return currentEpoch;
  if (currentEpoch.value !== null && currentEpoch.value < 1) return fail([...path, "currentEpoch"]);
  const rotationRequiredAt = nullableStr(raw.rotationRequiredAt, [...path, "rotationRequiredAt"]);
  if (!rotationRequiredAt.ok) return rotationRequiredAt;
  const members = arrayOf(raw.members, [...path, "members"], decodeGroupKeyringMember);
  if (!members.ok) return members;
  const pending = arrayOf(raw.pending, [...path, "pending"], decodePendingReshare);
  if (!pending.ok) return pending;
  const myWraps = arrayOf(raw.myWraps, [...path, "myWraps"], decodeMyGroupWrap);
  if (!myWraps.ok) return myWraps;
  if ("epochs" in raw) {
    const epochs = arrayOf(raw.epochs, [...path, "epochs"], decodeEpochProof);
    if (!epochs.ok) return epochs;
  }
  return ok({
    currentEpoch: currentEpoch.value,
    rotationRequiredAt: rotationRequiredAt.value,
    members: members.value,
  });
}

function decodeEpochProof(raw: unknown, path: Path = []): ValidationResult<EpochProof, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, EPOCH_PROOF_KEYS, path);
  if (!keys.ok) return keys;
  const groupId = id(raw.groupId, [...path, "groupId"]);
  if (!groupId.ok) return groupId;
  const epoch = int(raw.epoch, [...path, "epoch"]);
  if (!epoch.ok) return epoch;
  if (epoch.value < 1) return fail([...path, "epoch"]);
  const creatorId = id(raw.creatorId, [...path, "creatorId"]);
  if (!creatorId.ok) return creatorId;
  const creatorGeneration = int(raw.creatorGeneration, [...path, "creatorGeneration"]);
  if (!creatorGeneration.ok) return creatorGeneration;
  if (creatorGeneration.value < 1) return fail([...path, "creatorGeneration"]);
  const commitment = pgBytea(raw.commitment, [...path, "commitment"]);
  if (!commitment.ok) return commitment;
  const signature = pgBytea(raw.signature, [...path, "signature"]);
  if (!signature.ok) return signature;
  const commitmentBytes = fromPgBytea(commitment.value);
  if (commitmentBytes.length !== 32) return fail([...path, "commitment"]);
  const signatureBytes = fromPgBytea(signature.value);
  if (signatureBytes.length !== 64) return fail([...path, "signature"]);
  return ok({
    groupId: groupId.value,
    epoch: epoch.value,
    creatorId: creatorId.value,
    creatorGeneration: creatorGeneration.value,
    commitment: commitmentBytes,
    signature: signatureBytes,
  });
}

export function decodeEpochProofs(raw: unknown): ValidationResult<EpochProof[], WireIssue> {
  return arrayOf(raw, [], decodeEpochProof);
}

