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
 * The title and share are of the bill that changed last, for a guest who is on no other.
 */
export type GuestClaimPreview = {
  v: 3;
  displayName: string;
  expenseTitle: string;
  shareCents: number;
  groupName: string;
  /** What the guest still has to pay in the group. */
  owedCents: number;
  /** The last ledger fact the numbers count. The server says whether something of the guest's changed after it. */
  countedAtSeq: number;
};

/** What a link from before was sealed with. It is about one bill, and the server stops it once that bill changes. */
export type OneBillClaimPreview = Omit<GuestClaimPreview, "v" | "owedCents" | "countedAtSeq"> & { v: 2 };

export type OpenedClaimPreview = GuestClaimPreview | OneBillClaimPreview;

const PREVIEW_LABEL = "guest-claim-preview";
const ONE_BILL_KEYS = ["v", "displayName", "expenseTitle", "shareCents", "groupName"] as const;
const PREVIEW_KEYS = [...ONE_BILL_KEYS, "owedCents", "countedAtSeq"] as const;

const OneBillFields = z.object({
  shareCents: WireInt.check(z.gte(0), z.lte(MAX_EXPENSE_CENTS)),
  displayName: WireString,
  expenseTitle: WireString,
  groupName: WireString,
});

const CountFields = z.object({
  owedCents: WireInt.check(z.gte(0)),
  countedAtSeq: WireInt.check(z.gte(1)),
});

const PreviewVersion = z.object({ v: WireInt });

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

function decodePreviewJson(bytes: Uint8Array): OpenedClaimPreview {
  let raw: unknown;
  try {
    raw = JSON.parse(fromUtf8(bytes));
  } catch {
    throw new CryptoError("malformed", "claim preview is not JSON");
  }
  const { v } = capsuleFields(PreviewVersion, raw, "claim preview");
  if (v !== 2 && v !== 3) throw new CryptoError("unsupported", `claim preview schema v${v} is unknown`);
  const record = canonicalRecord(raw, v === 2 ? ONE_BILL_KEYS : PREVIEW_KEYS, "claim preview");
  const fields = capsuleFields(OneBillFields, record, "claim preview");
  const bill = {
    displayName: requireBoundedText(fields.displayName, "displayName", MAX_GUEST_DISPLAY_NAME_CODE_POINTS),
    expenseTitle: requireBoundedText(fields.expenseTitle, "expenseTitle", MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS),
    shareCents: fields.shareCents,
    groupName: requireBoundedText(fields.groupName, "groupName", MAX_GROUP_NAME_SCALARS),
  };
  return v === 2 ? { v, ...bill } : { v, ...bill, ...capsuleFields(CountFields, record, "claim preview") };
}

export function encodeGuestClaimPreview(preview: GuestClaimPreview): Uint8Array {
  const canonical = utf8(
    JSON.stringify({
      v: 3,
      displayName: preview.displayName,
      expenseTitle: preview.expenseTitle,
      shareCents: preview.shareCents,
      groupName: preview.groupName,
      owedCents: preview.owedCents,
      countedAtSeq: preview.countedAtSeq,
    }),
  );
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
}): Promise<OpenedClaimPreview> {
  return decodePreviewJson(
    await aeadOpen(await importAeadKey(input.linkKey), input.sealed, claimPreviewAad(input.scope)),
  );
}
