import * as z from "zod/mini";
import { MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS } from "@/ledger/domain/expense-limits";
import { MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { codePoints, MAX_GUEST_DISPLAY_NAME_CODE_POINTS } from "@/ledger/domain/fact-codec";
import { WireInt, WireString } from "@/shared/kernel/wire";
import { aeadOpen, aeadSeal, importAeadKey } from "@/keys/infrastructure/encryption";
import { encodeFields, fromUtf8, utf8 } from "@/shared/kernel/bytes";
import { canonicalRecord, capsuleFields } from "@/shared/kernel/canonical-record";
import { CryptoError } from "@/shared/kernel/crypto-error";
import { MAX_GROUP_NAME_SCALARS } from "@/shared/kernel/group-name";

/**
 * What a guest reads on `/claim` before deciding: sealed under the claim link's fragment key.
 * The title and share are of the bill that changed last, and say it all while it is the only one.
 */
export type GuestClaimPreview = {
  v: 3;
  displayName: string;
  expenseTitle: string;
  shareCents: number;
  groupName: string;
  billCount: number;
  /** What the guest still has to pay in the group. */
  owedCents: number;
  /** The day the numbers were taken, because a link is opened up to 30 days later. */
  countedOn: string;
};

const PREVIEW_LABEL = "guest-claim-preview";
const PREVIEW_KEYS = ["v", "displayName", "expenseTitle", "shareCents", "groupName", "billCount", "owedCents", "countedOn"] as const;

const ClaimPreviewFields = z.object({
  shareCents: WireInt.check(z.gte(0), z.lte(MAX_EXPENSE_CENTS)),
  displayName: WireString,
  expenseTitle: WireString,
  groupName: WireString,
  billCount: WireInt.check(z.gte(1)),
  owedCents: WireInt.check(z.gte(0)),
  countedOn: WireString.check(z.regex(/^\d{4}-\d{2}-\d{2}$/)),
});

type PreviewScope = { groupId: string; guestId: string; versionNo: number };

export function claimPreviewAad({ groupId, guestId, versionNo }: PreviewScope): Uint8Array {
  return encodeFields(PREVIEW_LABEL, [groupId, guestId, versionNo]);
}

function requireBoundedText(value: string, field: string, maxLength: number): string {
  const length = codePoints(value.trim());
  if (length < 1 || length > maxLength) {
    throw new CryptoError("malformed", `${field} is out of bounds`);
  }
  return value;
}

function decodePreviewJson(bytes: Uint8Array): GuestClaimPreview {
  let raw: unknown;
  try {
    raw = JSON.parse(fromUtf8(bytes));
  } catch {
    throw new CryptoError("malformed", "claim preview is not JSON");
  }
  const record = canonicalRecord(raw, PREVIEW_KEYS, "claim preview");
  if (record.v !== 3) throw new CryptoError("unsupported", "claim preview schema is not v3");
  const fields = capsuleFields(ClaimPreviewFields, record, "claim preview");
  return {
    v: 3,
    displayName: requireBoundedText(fields.displayName, "displayName", MAX_GUEST_DISPLAY_NAME_CODE_POINTS),
    expenseTitle: requireBoundedText(fields.expenseTitle, "expenseTitle", MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS),
    shareCents: fields.shareCents,
    groupName: requireBoundedText(fields.groupName, "groupName", MAX_GROUP_NAME_SCALARS),
    billCount: fields.billCount,
    owedCents: fields.owedCents,
    countedOn: fields.countedOn,
  };
}

export function encodeGuestClaimPreview(preview: GuestClaimPreview): Uint8Array {
  const canonical = utf8(JSON.stringify({
    v: 3,
    displayName: preview.displayName,
    expenseTitle: preview.expenseTitle,
    shareCents: preview.shareCents,
    groupName: preview.groupName,
    billCount: preview.billCount,
    owedCents: preview.owedCents,
    countedOn: preview.countedOn,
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
