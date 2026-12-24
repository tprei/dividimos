import { z } from "zod/mini";
import { fromPgBytea } from "@/shared/kernel/bytes";
import {
  CHAT_COMMITMENT_BYTES,
  CHAT_CT_MAX_BYTES,
  CHAT_CT_MIN_BYTES,
  CHAT_SIGNATURE_BYTES,
  type ChatEnvelope,
  type ChatScope,
  isCanonicalUuid,
  openChat,
} from "@/groups/infrastructure/message-format";
import type { ValidationResult } from "@/shared/kernel/result";
import type { UserProfile } from "@/people/domain/person";
import type { WireIssue } from "@/shared/kernel/wire";
import { CanonicalTimestamp } from "@/shared/kernel/timestamps";
import { decodeWire, pgByteaWithin, rejectAt, type Path, WireBool, WireString } from "@/shared/kernel/wire";
import { UserProfileSchema } from "@/people/infrastructure/profile-wire";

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

const ChatUuid = WireString.check(z.refine(isCanonicalUuid));

const MAX_INT4 = 2147483647;

const PositiveInt4 = z.int().check(z.gte(1), z.lte(MAX_INT4));

const SealedChatRowShape = z.strictObject({
  id: ChatUuid,
  clientId: ChatUuid,
  groupId: ChatUuid,
  senderId: ChatUuid,
  createdAt: CanonicalTimestamp,
  sender: z.nullable(UserProfileSchema),
  erased: WireBool,
  epoch: z.nullable(PositiveInt4),
  senderGeneration: z.nullable(PositiveInt4),
  ct: z.nullable(pgByteaWithin(CHAT_CT_MIN_BYTES, CHAT_CT_MAX_BYTES)),
  commitment: z.nullable(pgByteaWithin(CHAT_COMMITMENT_BYTES, CHAT_COMMITMENT_BYTES)),
  signature: z.nullable(pgByteaWithin(CHAT_SIGNATURE_BYTES, CHAT_SIGNATURE_BYTES)),
});

export const SealedChatRowSchema = z.pipe(
  SealedChatRowShape,
  z.transform((row, ctx): SealedChatRow => {
    if (row.sender !== null && row.sender.id !== row.senderId) {
      return rejectAt(ctx, ["sender", "id"]);
    }
    const base: SealedChatBase = {
      id: row.id,
      clientId: row.clientId,
      groupId: row.groupId,
      senderId: row.senderId,
      createdAt: row.createdAt,
      sender: row.sender,
    };
    if (row.erased) {
      if (row.epoch !== null) return rejectAt(ctx, ["epoch"]);
      if (row.senderGeneration !== null) return rejectAt(ctx, ["senderGeneration"]);
      if (row.ct !== null) return rejectAt(ctx, ["ct"]);
      if (row.commitment !== null) return rejectAt(ctx, ["commitment"]);
      if (row.signature !== null) return rejectAt(ctx, ["signature"]);
      return {
        ...base,
        erased: true,
        epoch: null,
        senderGeneration: null,
        ct: null,
        commitment: null,
        signature: null,
      };
    }
    if (row.epoch === null) return rejectAt(ctx, ["epoch"]);
    if (row.senderGeneration === null) return rejectAt(ctx, ["senderGeneration"]);
    if (row.ct === null) return rejectAt(ctx, ["ct"]);
    if (row.commitment === null) return rejectAt(ctx, ["commitment"]);
    if (row.signature === null) return rejectAt(ctx, ["signature"]);
    return {
      ...base,
      erased: false,
      epoch: row.epoch,
      senderGeneration: row.senderGeneration,
      ct: row.ct,
      commitment: row.commitment,
      signature: row.signature,
    };
  }),
) satisfies z.ZodMiniType<SealedChatRow>;

export function decodeSealedChatRow(raw: unknown, path: Path = []): ValidationResult<SealedChatRow, WireIssue> {
  return decodeWire(SealedChatRowSchema, raw, path);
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
