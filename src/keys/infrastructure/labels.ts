import { encodeFields, equalBytes, fromUtf8, utf8, type Field } from "@/shared/kernel/bytes";
import { CryptoError } from "@/shared/kernel/crypto-error";
import { hkdfSha256, sha256 } from "./hash";

export const KEYRING_WRAP_LABEL = "keyring-wrap";
export const KEYRING_WRAP_INFO = "dividimos/keyring-wrap/v1";
export const ACCOUNT_BUNDLE_LABEL = "account-bundle";
export const ACCOUNT_KEY_ENDORSEMENT_LABEL = "account-key-endorsement";
export const DEVICE_APPROVAL_LABEL = "device-approval";
export const DEVICE_APPROVAL_COMMIT_LABEL = "device-approval-commit";
export const DEVICE_APPROVAL_CODE_LABEL = "device-approval-code";
export const DEVICE_APPROVAL_INFO = "dividimos/device-approval/v1";
export const PASSKEY_PRF_INFO = "dividimos/passkey-prf/v1";
export const ACCOUNT_BACKUP_LABEL = "account-backup";
export const ACCOUNT_BACKUP_INFO = "dividimos/account-backup/v1";
export const SELF_DATA_INFO = "dividimos/self-data/v1";
export const RECEIPT_DIGEST_INFO = "dividimos/receipt-digest/v1";
export const VENDOR_DATA_INFO = "dividimos/vendor-data/v1";
export const VENDOR_DATA_SEED_BYTES = 32;
export const KEYRING_PAYLOAD_LABEL = "keyring";
export const INVITE_KEYRING_LABEL = "invite-keyring";
export const INVITE_LINK_TOKEN_INFO = "dividimos/invite-link-token/v1";
export const INVITE_LINK_KEY_INFO = "dividimos/invite-link-key/v1";
export const GUEST_LINK_TOKEN_INFO = "dividimos/guest-link-token/v1";
export const GUEST_LINK_KEY_INFO = "dividimos/guest-link-key/v1";
export const EPOCH_COMMITMENT_LABEL = "epoch-commitment";
export const EPOCH_COMMITMENT_SIGNATURE_LABEL = "epoch-commitment-signature";
export const PUSH_PREVIEW_SALT_LABEL = "push-preview-salt-v1";
export const PUSH_PREVIEW_KEY_LABEL = "push-preview-key-v1";
export const PUSH_PREVIEW_AAD_LABEL = "push-preview-v1";

const TAG_STRING = 0x01;
const TAG_INT = 0x02;
const TAG_BYTES = 0x03;

export function keyringWrapAad(
  groupId: string,
  epoch: number,
  recipientUserId: string,
  recipientGeneration: number,
): Uint8Array {
  return encodeFields(KEYRING_WRAP_LABEL, [groupId, epoch, recipientUserId, recipientGeneration]);
}

export function endorsementMessage(
  userId: string,
  generation: number,
  identityPublic: Uint8Array,
  encryptionPublic: Uint8Array,
): Uint8Array {
  return encodeFields(ACCOUNT_KEY_ENDORSEMENT_LABEL, [
    userId,
    generation,
    identityPublic,
    encryptionPublic,
  ]);
}

export function deviceApprovalAad(userId: string, requestId: string): Uint8Array {
  return encodeFields(DEVICE_APPROVAL_LABEL, [userId, requestId]);
}

export function accountBackupAad(userId: string, generation: number): Uint8Array {
  return encodeFields(ACCOUNT_BACKUP_LABEL, [userId, generation]);
}

export function epochCommitmentInput(groupId: string, epoch: number): Uint8Array {
  return encodeFields(EPOCH_COMMITMENT_LABEL, [groupId, epoch]);
}

export function epochCommitmentMessage(input: {
  groupId: string;
  epoch: number;
  creatorId: string;
  creatorGeneration: number;
  commitment: Uint8Array;
}): Uint8Array {
  return encodeFields(EPOCH_COMMITMENT_SIGNATURE_LABEL, [
    input.groupId,
    input.epoch,
    input.creatorId,
    input.creatorGeneration,
    input.commitment,
  ]);
}

export function pushPreviewSalt(groupId: string, epoch: number): Uint8Array {
  return encodeFields(PUSH_PREVIEW_SALT_LABEL, [groupId, epoch]);
}

export function pushPreviewInfo(): Uint8Array {
  return encodeFields(PUSH_PREVIEW_KEY_LABEL, []);
}

export function pushPreviewAad(groupId: string, epoch: number, eventId: number, kind: string): Uint8Array {
  return encodeFields(PUSH_PREVIEW_AAD_LABEL, [groupId, epoch, eventId, kind]);
}

export type AccountBundle = {
  userId: string;
  generation: number;
  identityPkcs8: Uint8Array;
  encryptionPkcs8: Uint8Array;
  vendorDataSeed: Uint8Array;
};

export function accountBundleBytes(
  userId: string,
  generation: number,
  identityPkcs8: Uint8Array,
  encryptionPkcs8: Uint8Array,
  vendorDataSeed: Uint8Array,
): Uint8Array {
  requireVendorDataSeed(vendorDataSeed);
  return encodeFields(ACCOUNT_BUNDLE_LABEL, [userId, generation, identityPkcs8, encryptionPkcs8, vendorDataSeed]);
}

export function parseAccountBundle(bytes: Uint8Array): AccountBundle {
  const reader = { bytes, offset: 0 };
  skipLabel(reader, ACCOUNT_BUNDLE_LABEL);
  const userId = readStringField(reader);
  const generation = readIntField(reader);
  const identityPkcs8 = readBytesField(reader);
  const encryptionPkcs8 = readBytesField(reader);
  const vendorDataSeed = readBytesField(reader);
  requireVendorDataSeed(vendorDataSeed);
  if (reader.offset !== bytes.length) {
    throw new CryptoError("malformed", "account bundle has trailing bytes");
  }
  return { userId, generation, identityPkcs8, encryptionPkcs8, vendorDataSeed };
}

export type KeyringEpochKey = { epoch: number; key: Uint8Array };

export function inviteKeyringAad(groupId: string): Uint8Array {
  return encodeFields(INVITE_KEYRING_LABEL, [groupId]);
}

export function keyringPayloadBytes(groupId: string, epochs: readonly KeyringEpochKey[]): Uint8Array {
  const fields: Field[] = [groupId];
  for (const entry of epochs) fields.push(entry.epoch, entry.key);
  return encodeFields(KEYRING_PAYLOAD_LABEL, fields);
}

export function parseKeyringPayload(bytes: Uint8Array): { groupId: string; epochs: KeyringEpochKey[] } {
  const reader = { bytes, offset: 0 };
  skipLabel(reader, KEYRING_PAYLOAD_LABEL);
  const groupId = readStringField(reader);
  const epochs: KeyringEpochKey[] = [];
  while (reader.offset < bytes.length) {
    const epoch = readIntField(reader);
    epochs.push({ epoch, key: readBytesField(reader) });
  }
  return { groupId, epochs };
}

export async function deriveSelfDataKeyBytes(
  identityPkcs8: Uint8Array,
  userId: string,
): Promise<Uint8Array> {
  return hkdfSha256({ ikm: identityPkcs8, salt: utf8(userId), info: utf8(SELF_DATA_INFO), length: 32 });
}

export async function deriveVendorDataKeyBytes(seed: Uint8Array): Promise<Uint8Array> {
  requireVendorDataSeed(seed);
  return hkdfSha256({ ikm: seed, salt: new Uint8Array(0), info: utf8(VENDOR_DATA_INFO), length: 32 });
}

export async function deriveReceiptDigestKeyBytes(
  identityPkcs8: Uint8Array,
  userId: string,
): Promise<Uint8Array> {
  return hkdfSha256({
    ikm: identityPkcs8,
    salt: utf8(userId),
    info: utf8(RECEIPT_DIGEST_INFO),
    length: 32,
  });
}

export async function derivePasskeyBackupKeyBytes(prfOutput: Uint8Array): Promise<Uint8Array> {
  return hkdfSha256({
    ikm: prfOutput,
    salt: new Uint8Array(0),
    info: utf8(ACCOUNT_BACKUP_INFO),
    length: 32,
  });
}

export async function passkeyPrfSalt(): Promise<Uint8Array> {
  return sha256(utf8(PASSKEY_PRF_INFO));
}

type FieldReader = { bytes: Uint8Array; offset: number };

function skipLabel(reader: FieldReader, label: string): void {
  const labelBytes = utf8(label);
  if (reader.bytes.length < labelBytes.length) {
    throw new CryptoError("malformed", "payload shorter than label");
  }
  if (!equalBytes(reader.bytes.slice(0, labelBytes.length), labelBytes)) {
    throw new CryptoError("malformed", "unexpected label");
  }
  reader.offset = labelBytes.length;
}

function readTag(reader: FieldReader, expected: number): void {
  if (reader.offset + 1 > reader.bytes.length || reader.bytes[reader.offset] !== expected) {
    throw new CryptoError("malformed", "unexpected field tag");
  }
  reader.offset += 1;
}

function readLength(reader: FieldReader): number {
  if (reader.offset + 4 > reader.bytes.length) {
    throw new CryptoError("malformed", "truncated field length");
  }
  let length = 0;
  for (let i = 0; i < 4; i += 1) {
    length = length * 256 + (reader.bytes[reader.offset] ?? 0);
    reader.offset += 1;
  }
  return length;
}

function readData(reader: FieldReader, length: number): Uint8Array {
  if (reader.offset + length > reader.bytes.length) {
    throw new CryptoError("malformed", "truncated field data");
  }
  const data = reader.bytes.slice(reader.offset, reader.offset + length);
  reader.offset += length;
  return data;
}

function readStringField(reader: FieldReader): string {
  readTag(reader, TAG_STRING);
  return fromUtf8(readData(reader, readLength(reader)));
}

function readIntField(reader: FieldReader): number {
  readTag(reader, TAG_INT);
  const length = readLength(reader);
  if (length !== 8) throw new CryptoError("malformed", "integer field must be 8 bytes");
  let value = 0;
  for (const byte of readData(reader, length)) value = value * 256 + byte;
  if (!Number.isSafeInteger(value)) {
    throw new CryptoError("malformed", "integer field out of range");
  }
  return value;
}

function readBytesField(reader: FieldReader): Uint8Array {
  readTag(reader, TAG_BYTES);
  return readData(reader, readLength(reader));
}

function requireVendorDataSeed(seed: Uint8Array): void {
  if (!(seed instanceof Uint8Array) || seed.length !== VENDOR_DATA_SEED_BYTES) {
    throw new CryptoError("malformed", "vendor data seed must be 32 bytes");
  }
}
