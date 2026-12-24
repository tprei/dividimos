import { aeadOpen, aeadSeal } from "@/keys/infrastructure/encryption";
import { concatBytes, encodeFields, equalBytes, toBase64Url, utf8 } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import { randomBytes, sha256 } from "@/keys/infrastructure/hash";
import { sign, verifySignature } from "@/keys/infrastructure/signing";

export type ChatScope = {
  groupId: string;
  clientId: string;
  senderId: string;
  senderGeneration: number;
  epoch: number;
};

export type ChatEnvelope = ChatScope & {
  ct: Uint8Array;
  commitment: Uint8Array;
  signature: Uint8Array;
};

export type ChatTextV1 = { v: 1; text: string; salt: string };

const TEXT_MAX_SCALARS = 2000;
export const CHAT_COMMITMENT_BYTES = 32;
export const CHAT_SIGNATURE_BYTES = 64;
const AEAD_OVERHEAD_BYTES = 28;
const PLAINTEXT_VERSION_V1 = 0x01;
const SALT_BYTES = 32;
// The minimum capsule carries one text byte: a zero-length text is not a valid message.
export const CHAT_CT_MIN_BYTES = AEAD_OVERHEAD_BYTES + 1 + SALT_BYTES + 1;
export const CHAT_CT_MAX_BYTES = 8192;
const MAX_INT4 = 2147483647;
// ignoreBOM keeps a leading U+FEFF in the text, so utf8(text) is byte-identical to the decrypted tail.
const CHAT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isCanonicalUuid(value: string): boolean {
  return CANONICAL_UUID.test(value);
}

function scopeFields(scope: ChatScope): [string, string, string, number, number] {
  return [scope.groupId, scope.clientId, scope.senderId, scope.senderGeneration, scope.epoch];
}

function assertScope(scope: ChatScope): void {
  if (!isCanonicalUuid(scope.groupId) || !isCanonicalUuid(scope.clientId) || !isCanonicalUuid(scope.senderId)) {
    throw new CryptoError("malformed", "chat scope ids must be canonical lowercase uuids");
  }
  const counters = [scope.senderGeneration, scope.epoch];
  if (!counters.every((value) => Number.isSafeInteger(value) && value >= 1 && value <= MAX_INT4)) {
    throw new CryptoError("malformed", "chat scope generation and epoch must be positive int4 counters");
  }
}

function assertText(text: string): void {
  let scalars = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0 || (code >= 0xd800 && code <= 0xdfff)) {
      throw new CryptoError("malformed", "chat text contains NUL or a lone surrogate");
    }
    scalars += 1;
  }
  if (scalars < 1 || scalars > TEXT_MAX_SCALARS) {
    throw new CryptoError("malformed", "chat text must be 1 to 2000 scalars");
  }
}

function assertEnvelopeShape(envelope: ChatEnvelope): void {
  assertScope(envelope);
  if (envelope.ct.length < CHAT_CT_MIN_BYTES || envelope.ct.length > CHAT_CT_MAX_BYTES) {
    throw new CryptoError("malformed", "chat ciphertext length is out of bounds");
  }
  if (envelope.commitment.length !== CHAT_COMMITMENT_BYTES) {
    throw new CryptoError("malformed", "chat commitment must be 32 bytes");
  }
  if (envelope.signature.length !== CHAT_SIGNATURE_BYTES) {
    throw new CryptoError("malformed", "chat signature must be 64 bytes");
  }
}

function aad(scope: ChatScope): Uint8Array {
  return encodeFields("chat-message", scopeFields(scope));
}

export function chatMessageSignatureInput(scope: ChatScope, ctDigest: Uint8Array, commitment: Uint8Array): Uint8Array {
  return encodeFields("chat-message-signature", [...scopeFields(scope), ctDigest, commitment]);
}

export async function chatTextCommitment(scope: ChatScope, salt: Uint8Array, text: string): Promise<Uint8Array> {
  return sha256(encodeFields("chat-text-commitment", [...scopeFields(scope), salt, text]));
}

function decodeText(bytes: Uint8Array): string {
  try {
    return CHAT_UTF8.decode(bytes);
  } catch {
    throw new CryptoError("malformed", "chat plaintext is not valid utf-8");
  }
}

// The caller owns the input objects and can mutate them while the awaits below are pending.
function snapshotScope(scope: ChatScope): ChatScope {
  return {
    groupId: scope.groupId,
    clientId: scope.clientId,
    senderId: scope.senderId,
    senderGeneration: scope.senderGeneration,
    epoch: scope.epoch,
  };
}

function snapshotEnvelope(envelope: ChatEnvelope): ChatEnvelope {
  return {
    ...snapshotScope(envelope),
    ct: envelope.ct.slice(),
    commitment: envelope.commitment.slice(),
    signature: envelope.signature.slice(),
  };
}

export async function sealChat(input: {
  scope: ChatScope;
  key: CryptoKey;
  signingKey: CryptoKey;
  text: string;
}): Promise<ChatEnvelope> {
  const scope = snapshotScope(input.scope);
  const { key, signingKey, text } = input;
  assertScope(scope);
  assertText(text);
  const salt = randomBytes(SALT_BYTES);
  const ct = await aeadSeal(key, concatBytes(Uint8Array.of(PLAINTEXT_VERSION_V1), salt, utf8(text)), aad(scope));
  const commitment = await chatTextCommitment(scope, salt, text);
  const signature = await sign(signingKey, chatMessageSignatureInput(scope, await sha256(ct), commitment));
  return { ...scope, ct, commitment, signature };
}

export async function openChat(input: {
  envelope: ChatEnvelope;
  key: CryptoKey;
  identityPublicRaw: Uint8Array;
}): Promise<ChatTextV1> {
  const envelope = snapshotEnvelope(input.envelope);
  const { key, identityPublicRaw } = input;
  assertEnvelopeShape(envelope);
  const message = chatMessageSignatureInput(envelope, await sha256(envelope.ct), envelope.commitment);
  if (!(await verifySignature(identityPublicRaw, message, envelope.signature))) {
    throw new CryptoError("bad_signature", "chat message signature does not verify");
  }
  const plaintext = await aeadOpen(key, envelope.ct, aad(envelope));
  if (plaintext[0] !== PLAINTEXT_VERSION_V1) {
    throw new CryptoError("unsupported", "chat plaintext version is not supported");
  }
  const salt = plaintext.slice(1, 1 + SALT_BYTES);
  const text = decodeText(plaintext.subarray(1 + SALT_BYTES));
  assertText(text);
  if (!equalBytes(await chatTextCommitment(envelope, salt, text), envelope.commitment)) {
    throw new CryptoError("bad_signature", "chat text does not match its signed commitment");
  }
  return { v: 1, text, salt: toBase64Url(salt) };
}
