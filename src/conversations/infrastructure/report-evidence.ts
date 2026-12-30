import { equalBytes, fromPgBytea } from "@/shared/kernel/bytes";
import {
  CHAT_COMMITMENT_BYTES,
  CHAT_SIGNATURE_BYTES,
  chatMessageSignatureInput,
  chatTextCommitment,
  isCanonicalUuid,
} from "@/groups/infrastructure/message-format";
import { type ChatScope } from "@/groups/domain/message";
import { verifySignature } from "@/keys/infrastructure/signing";
import {
  isExactReportRecord,
  parseReportMessageOpening,
  type ReportMessageEvidence,
} from "@/conversations/domain/report";
import { RequestError } from "@/shared/kernel/request-error";

export type LiveReportChatBinding = Readonly<{
  kind: "live";
  groupId: string;
  clientId: string;
  epoch: number;
  senderGeneration: number;
  ctDigest: string;
  commitment: string;
  authorSignature: string;
}>;

const LIVE_BINDING_KEYS = [
  "kind",
  "groupId",
  "clientId",
  "epoch",
  "senderGeneration",
  "ctDigest",
  "commitment",
  "authorSignature",
] as const;
const SHA256_BYTES = 32;
const MAX_INT4 = 2147483647;

function isPositiveInt4(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_INT4;
}

function bindingBytes(value: unknown, length: number): Uint8Array {
  if (typeof value !== "string" || value.length !== 2 + 2 * length || !/^\\x[0-9a-f]+$/.test(value)) {
    throw new RequestError("invalid_wire");
  }
  return fromPgBytea(value);
}

export async function verifyReportMessageEvidence(input: {
  targetUserId: string;
  binding: LiveReportChatBinding;
  authorPublicRaw: Uint8Array;
  evidence: ReportMessageEvidence;
}): Promise<void> {
  const { targetUserId, binding, authorPublicRaw, evidence } = input;
  if (typeof targetUserId !== "string" || !isCanonicalUuid(targetUserId)) {
    throw new RequestError("invalid_argument");
  }
  if (!isExactReportRecord(binding, LIVE_BINDING_KEYS)) throw new RequestError("invalid_wire");

  // Capture all signed fields and the opening before the first await. Sender identity
  // comes from the requested target checked by the binding RPC, never from evidence.
  const { kind, groupId, clientId, senderGeneration, epoch } = binding;
  if (
    kind !== "live" ||
    typeof groupId !== "string" ||
    !isCanonicalUuid(groupId) ||
    typeof clientId !== "string" ||
    !isCanonicalUuid(clientId) ||
    !isPositiveInt4(senderGeneration) ||
    !isPositiveInt4(epoch)
  ) {
    throw new RequestError("invalid_wire");
  }
  const scope: ChatScope = { groupId, clientId, senderId: targetUserId, senderGeneration, epoch };
  const ctDigest = bindingBytes(binding.ctDigest, SHA256_BYTES);
  const commitment = bindingBytes(binding.commitment, CHAT_COMMITMENT_BYTES);
  const signature = bindingBytes(binding.authorSignature, CHAT_SIGNATURE_BYTES);
  const { text, saltBytes } = parseReportMessageOpening(evidence);
  const signed = chatMessageSignatureInput(scope, ctDigest, commitment);

  // The caller must resolve this historical key from (targetUserId, senderGeneration).
  if (
    !(await verifySignature(new Uint8Array(authorPublicRaw), signed, signature)) ||
    !equalBytes(await chatTextCommitment(scope, saltBytes, text), commitment)
  ) {
    throw new RequestError("invalid_argument");
  }
}
