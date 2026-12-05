import { aeadOpen, aeadSeal, importAeadKey } from "@/lib/e2ee/aead";
import { fromBase64Url, fromUtf8, toBase64Url, utf8 } from "@/lib/e2ee/bytes";
import { assertCanonicalGroupName } from "@/lib/e2ee/group-name";
import { E2eeError } from "@/lib/e2ee/errors";
import { hkdfSha256 } from "@/lib/e2ee/hash";
import { pushPreviewAad, pushPreviewInfo, pushPreviewSalt } from "@/lib/e2ee/labels";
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

function assertPositiveCounter(value: number, field: string): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new E2eeError("malformed", `${field} must be a positive integer`);
  }
}

export function parseSealedPushPreview(input: unknown): SealedPushPreview | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  if (!("v" in input) || !("groupId" in input) || !("epoch" in input)) return null;
  if (!("eventId" in input) || !("kind" in input) || !("ct" in input)) return null;
  const { v, groupId, epoch, eventId, kind, ct } = input;
  if (v !== 1) return null;
  if (typeof groupId !== "string") return null;
  if (typeof epoch !== "number" || !Number.isSafeInteger(epoch) || epoch < 1) return null;
  if (typeof eventId !== "number" || !Number.isSafeInteger(eventId) || eventId < 1) return null;
  if (typeof kind !== "string") return null;
  if (typeof ct !== "string" || ct.length < 1 || ct.length > PUSH_PREVIEW_CT_MAX_CHARS || !BASE64URL.test(ct)) {
    return null;
  }
  return { v: 1, groupId, epoch, eventId, kind, ct };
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
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  if (!("v" in raw) || !("groupName" in raw)) return null;
  const keys = Object.keys(raw);
  if (keys.length !== 2 || keys[0] !== "v" || keys[1] !== "groupName") return null;
  const { v, groupName } = raw;
  if (v !== 1 || typeof groupName !== "string") return null;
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
