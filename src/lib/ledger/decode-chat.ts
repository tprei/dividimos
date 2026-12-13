import { fromPgBytea } from "@/lib/e2ee/bytes";
import {
  CHAT_COMMITMENT_BYTES,
  CHAT_CT_MAX_BYTES,
  CHAT_CT_MIN_BYTES,
  CHAT_SIGNATURE_BYTES,
  type ChatEnvelope,
  type ChatScope,
  isCanonicalUuid,
  openChat,
} from "@/lib/e2ee/chat-message";
import type { ValidationResult } from "@/lib/expense-money";
import type { UserProfile, WireIssue } from "@/types/ledger";
import { canonicalizeTimestamp } from "./decode";
import { fail, ok, type Path } from "@/lib/wire";
import {
  bool,
  decodeUserProfile,
  exactKeys,
  isRecord,
  pgBytea,
} from "./decode-expense";

type SealedChatBase = {
  id: string;
  clientId: string;
  groupId: string;
  senderId: string;
  createdAt: string;
  sender: UserProfile | null;
};

export type SealedChatLive = SealedChatBase & {
  erased: false;
  epoch: number;
  senderGeneration: number;
  ct: string;
  commitment: string;
  signature: string;
};

export type SealedChatTombstone = SealedChatBase & {
  erased: true;
  epoch: null;
  senderGeneration: null;
  ct: null;
  commitment: null;
  signature: null;
};

export type SealedChatRow = SealedChatLive | SealedChatTombstone;

export type ChatEvidence = {
  scope: ChatScope;
  commitment: Uint8Array;
  signature: Uint8Array;
  salt: string;
};

export type OpenedChatMessage = SealedChatBase &
  ({ erased: false; content: string; evidence: ChatEvidence } | { erased: true; content: null; evidence: null });

const SEALED_CHAT_KEYS = [
  "id",
  "clientId",
  "groupId",
  "senderId",
  "createdAt",
  "sender",
  "erased",
  "epoch",
  "senderGeneration",
  "ct",
  "commitment",
  "signature",
] as const;

const TOMBSTONE_NULL_KEYS = ["epoch", "senderGeneration", "ct", "commitment", "signature"] as const;

function uuid(val: unknown, path: Path): ValidationResult<string, WireIssue> {
  if (typeof val === "string" && isCanonicalUuid(val)) return ok(val);
  return fail(path);
}

const MAX_INT4 = 2147483647;

function positiveInt4(val: unknown, path: Path): ValidationResult<number, WireIssue> {
  if (typeof val === "number" && Number.isSafeInteger(val) && val >= 1 && val <= MAX_INT4) return ok(val);
  return fail(path);
}

function byteaBetween(val: unknown, path: Path, min: number, max: number): ValidationResult<string, WireIssue> {
  const bytea = pgBytea(val, path);
  if (!bytea.ok) return bytea;
  const length = (bytea.value.length - 2) / 2;
  if (length < min || length > max) return fail(path);
  return ok(bytea.value);
}

export function decodeSealedChatRow(raw: unknown, path: Path = []): ValidationResult<SealedChatRow, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, SEALED_CHAT_KEYS, path);
  if (!keys.ok) return keys;
  const id = uuid(raw.id, [...path, "id"]);
  if (!id.ok) return id;
  const clientId = uuid(raw.clientId, [...path, "clientId"]);
  if (!clientId.ok) return clientId;
  const groupId = uuid(raw.groupId, [...path, "groupId"]);
  if (!groupId.ok) return groupId;
  const senderId = uuid(raw.senderId, [...path, "senderId"]);
  if (!senderId.ok) return senderId;
  const createdAt = canonicalizeTimestamp(raw.createdAt, [...path, "createdAt"]);
  if (!createdAt.ok) return createdAt;
  const sender: ValidationResult<UserProfile | null, WireIssue> =
    raw.sender === null ? ok(null) : decodeUserProfile(raw.sender, [...path, "sender"]);
  if (!sender.ok) return sender;
  if (sender.value !== null && sender.value.id !== senderId.value) return fail([...path, "sender", "id"]);
  const erased = bool(raw.erased, [...path, "erased"]);
  if (!erased.ok) return erased;
  const base: SealedChatBase = {
    id: id.value,
    clientId: clientId.value,
    groupId: groupId.value,
    senderId: senderId.value,
    createdAt: createdAt.value,
    sender: sender.value,
  };
  if (erased.value) {
    for (const key of TOMBSTONE_NULL_KEYS) {
      if (raw[key] !== null) return fail([...path, key]);
    }
    const tombstone: SealedChatTombstone = {
      ...base,
      erased: true,
      epoch: null,
      senderGeneration: null,
      ct: null,
      commitment: null,
      signature: null,
    };
    return ok(tombstone);
  }
  const epoch = positiveInt4(raw.epoch, [...path, "epoch"]);
  if (!epoch.ok) return epoch;
  const senderGeneration = positiveInt4(raw.senderGeneration, [...path, "senderGeneration"]);
  if (!senderGeneration.ok) return senderGeneration;
  const ct = byteaBetween(raw.ct, [...path, "ct"], CHAT_CT_MIN_BYTES, CHAT_CT_MAX_BYTES);
  if (!ct.ok) return ct;
  const commitment = byteaBetween(
    raw.commitment,
    [...path, "commitment"],
    CHAT_COMMITMENT_BYTES,
    CHAT_COMMITMENT_BYTES,
  );
  if (!commitment.ok) return commitment;
  const signature = byteaBetween(
    raw.signature,
    [...path, "signature"],
    CHAT_SIGNATURE_BYTES,
    CHAT_SIGNATURE_BYTES,
  );
  if (!signature.ok) return signature;
  const live: SealedChatLive = {
    ...base,
    erased: false,
    epoch: epoch.value,
    senderGeneration: senderGeneration.value,
    ct: ct.value,
    commitment: commitment.value,
    signature: signature.value,
  };
  return ok(live);
}

export async function openSealedChatRow(
  ...args: [row: SealedChatTombstone] | [row: SealedChatLive, key: CryptoKey, identityPublicRaw: Uint8Array]
): Promise<OpenedChatMessage> {
  const [row] = args;
  const base: SealedChatBase = {
    id: row.id,
    clientId: row.clientId,
    groupId: row.groupId,
    senderId: row.senderId,
    createdAt: row.createdAt,
    sender: row.sender,
  };
  if (args.length === 1) return { ...base, erased: true, content: null, evidence: null };
  const [live, key, identityPublicRaw] = args;
  const scope: ChatScope = {
    groupId: live.groupId,
    clientId: live.clientId,
    senderId: live.senderId,
    senderGeneration: live.senderGeneration,
    epoch: live.epoch,
  };
  const envelope: ChatEnvelope = {
    ...scope,
    ct: fromPgBytea(live.ct),
    commitment: fromPgBytea(live.commitment),
    signature: fromPgBytea(live.signature),
  };
  const opened = await openChat({ envelope, key, identityPublicRaw });
  return {
    ...base,
    erased: false,
    content: opened.text,
    evidence: { scope, commitment: envelope.commitment, signature: envelope.signature, salt: opened.salt },
  };
}
