import { aeadOpen, aeadSeal, importAeadKey } from "./aead";
import { encodeFields, fromUtf8, utf8 } from "./bytes";
import { E2eeError } from "./errors";

/** What a guest reads on `/claim` before deciding: sealed under the claim link's fragment key. */
export type GuestClaimPreview = {
  v: 1;
  displayName: string;
  expenseTitle: string;
  shareCents: number;
};

const PREVIEW_LABEL = "guest-claim-preview";
const MAX_NAME_LENGTH = 80;
const MAX_TITLE_LENGTH = 160;
const MAX_CENTS = 99_999_999;

type PreviewScope = { groupId: string; guestId: string; versionNo: number };

export function claimPreviewAad({ groupId, guestId, versionNo }: PreviewScope): Uint8Array {
  return encodeFields(PREVIEW_LABEL, [groupId, guestId, versionNo]);
}

function requireBoundedText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string") throw new E2eeError("malformed", `${field} is not a string`);
  if (value.trim().length < 1 || value.length > maxLength) {
    throw new E2eeError("malformed", `${field} is out of bounds`);
  }
  return value;
}

function decodePreviewJson(bytes: Uint8Array): GuestClaimPreview {
  let raw: unknown;
  try {
    raw = JSON.parse(fromUtf8(bytes));
  } catch {
    throw new E2eeError("malformed", "claim preview is not JSON");
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new E2eeError("malformed", "claim preview is not an object");
  }
  const keys = Object.keys(raw);
  if (keys.length !== 4 || !keys.every((key, index) => key === ["v", "displayName", "expenseTitle", "shareCents"][index])) {
    throw new E2eeError("malformed", "claim preview keys are not exactly the canonical four");
  }
  const record = raw as Record<string, unknown>;
  if (record.v !== 1) throw new E2eeError("unsupported", "claim preview schema is not v1");
  const shareCents = record.shareCents;
  if (typeof shareCents !== "number" || !Number.isInteger(shareCents) || shareCents < 0 || shareCents > MAX_CENTS) {
    throw new E2eeError("malformed", "shareCents is out of bounds");
  }
  return {
    v: 1,
    displayName: requireBoundedText(record.displayName, "displayName", MAX_NAME_LENGTH),
    expenseTitle: requireBoundedText(record.expenseTitle, "expenseTitle", MAX_TITLE_LENGTH),
    shareCents,
  };
}

export function encodeGuestClaimPreview(preview: GuestClaimPreview): Uint8Array {
  const canonical = utf8(JSON.stringify({
    v: 1,
    displayName: preview.displayName,
    expenseTitle: preview.expenseTitle,
    shareCents: preview.shareCents,
  }));
  decodePreviewJson(canonical);
  return canonical;
}

export async function sealGuestClaimPreview(input: {
  linkKey: Uint8Array;
  scope: PreviewScope;
  preview: GuestClaimPreview;
}): Promise<Uint8Array> {
  return aeadSeal(
    await importAeadKey(input.linkKey),
    encodeGuestClaimPreview(input.preview),
    claimPreviewAad(input.scope),
  );
}

export async function openGuestClaimPreview(input: {
  linkKey: Uint8Array;
  scope: PreviewScope;
  sealed: Uint8Array;
}): Promise<GuestClaimPreview> {
  return decodePreviewJson(
    await aeadOpen(await importAeadKey(input.linkKey), input.sealed, claimPreviewAad(input.scope)),
  );
}
