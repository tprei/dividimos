import { z } from "zod/mini";
import { aeadOpen, aeadSeal, importAeadKey } from "@/lib/e2ee/aead";
import { fromBase64Url, fromUtf8, toBase64Url, utf8 } from "@/lib/e2ee/bytes";
import { assertCanonicalGroupName } from "@/lib/e2ee/group-name";
import { E2eeError } from "@/lib/e2ee/errors";
import { hkdfSha256 } from "@/lib/e2ee/hash";
import { pushPreviewAad, pushPreviewInfo, pushPreviewSalt } from "@/lib/e2ee/labels";
import { JsonObject, WireString } from "@/lib/wire";
import type { Database } from "@/types/database";

export type PushPreviewEventKind = Database["public"]["Enums"]["event_kind"];

export type SealedPushPreview = {
  v: 1;
  groupId: string;
  epoch: number;
  eventId: number;
  kind: string;
  ct: string;
};

export type SealWebPushPreviewInput = {
  key: CryptoKey;
  groupId: string;
  epoch: number;
  eventId: number;
  kind: PushPreviewEventKind;
  groupName: string;
};

export const PUSH_PREVIEW_CT_MAX_CHARS = 512;
export const PUSH_PREVIEW_ENVELOPE_MAX_CHARS = 2048;

const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const BASE64URL = /^[A-Za-z0-9_-]+$/;

const SealedPushPreviewSchema = z.object({
  v: z.literal(1),
  groupId: WireString,
  epoch: z.int().check(z.gte(1)),
  eventId: z.int().check(z.gte(1)),
  kind: WireString,
  ct: WireString.check(z.minLength(1), z.maxLength(PUSH_PREVIEW_CT_MAX_CHARS), z.regex(BASE64URL)),
});
const PreviewPlaintextSchema = z.object({ v: z.literal(1), groupName: WireString });

function assertPositiveCounter(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new E2eeError("malformed", `${field} must be a positive integer`);
  }
}

export function parseSealedPushPreview(input: unknown): SealedPushPreview | null {
  const parsed = SealedPushPreviewSchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}

export async function sealWebPushPreview(input: SealWebPushPreviewInput): Promise<SealedPushPreview> {
  const { key, groupId, epoch, eventId, kind, groupName } = input;
  if (!CANONICAL_UUID.test(groupId)) {
    throw new E2eeError("malformed", "group id must be a canonical lowercase uuid");
  }
  assertPositiveCounter(epoch, "epoch");
  assertPositiveCounter(eventId, "event id");
  if (kind.length < 1 || kind.length > 64) {
    throw new E2eeError("malformed", "event kind must be 1 to 64 characters");
  }
  assertCanonicalGroupName(groupName);
  const plaintext = utf8(JSON.stringify({ v: 1, groupName }));
  const sealed = await aeadSeal(key, plaintext, pushPreviewAad(groupId, epoch, eventId, kind));
  const ct = toBase64Url(sealed);
  if (ct.length > PUSH_PREVIEW_CT_MAX_CHARS) {
    throw new E2eeError("malformed", "sealed preview exceeds the ciphertext bound");
  }
  return { v: 1, groupId, epoch, eventId, kind, ct };
}

export async function openWebPushPreview(input: {
  key: CryptoKey;
  envelope: SealedPushPreview;
}): Promise<string | null> {
  const envelope = parseSealedPushPreview(input.envelope);
  if (envelope === null) return null;
  let sealed: Uint8Array;
  try {
    sealed = fromBase64Url(envelope.ct);
  } catch {
    return null;
  }
  let plaintext: Uint8Array;
  try {
    plaintext = await aeadOpen(
      input.key,
      sealed,
      pushPreviewAad(envelope.groupId, envelope.epoch, envelope.eventId, envelope.kind),
    );
  } catch {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(fromUtf8(plaintext));
  } catch {
    return null;
  }
  const record = JsonObject.safeParse(raw);
  if (!record.success) return null;
  const keys = Object.keys(record.data);
  if (keys.length !== 2 || keys[0] !== "v" || keys[1] !== "groupName") return null;
  const preview = PreviewPlaintextSchema.safeParse(record.data);
  if (!preview.success) return null;
  const { groupName } = preview.data;
  try {
    assertCanonicalGroupName(groupName);
  } catch {
    return null;
  }
  return groupName;
}

export async function deriveWebPushPreviewKey(input: {
  epochKeyRaw: Uint8Array;
  groupId: string;
  epoch: number;
}): Promise<CryptoKey> {
  if (input.epochKeyRaw.length !== 32) {
    throw new E2eeError("malformed", "epoch key must be 32 bytes");
  }
  const material = await hkdfSha256({
    ikm: input.epochKeyRaw,
    salt: pushPreviewSalt(input.groupId, input.epoch),
    info: pushPreviewInfo(),
    length: 32,
  });
  return importAeadKey(material);
}
