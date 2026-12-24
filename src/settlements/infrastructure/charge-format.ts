import { z } from "zod/mini";
import { MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { WireString } from "@/shared/kernel/wire";
import { aeadOpen, aeadSeal } from "@/keys/infrastructure/encryption";
import { encodeFields, fromUtf8, utf8 } from "@/shared/kernel/bytes";
import { canonicalRecord, capsuleFields } from "@/shared/kernel/canonical-record";
import { E2eeError } from "@/shared/kernel/crypto-error";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";

export type VendorChargeV1 = { v: 1; amountCents: number; description: string | null };

const AEAD_OVERHEAD_BYTES = 28;
export const VENDOR_CHARGE_CT_MIN_BYTES = AEAD_OVERHEAD_BYTES + 1;
export const VENDOR_CHARGE_CT_MAX_BYTES = 1024;
const AMOUNT_MIN_CENTS = 1;
const DESCRIPTION_MAX_SCALARS = 160;
const MAX_INT4 = 2147483647;
const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VALUE_KEYS = ["v", "amountCents", "description"] as const;
const VendorValueFields = z.object({
  amountCents: z.int().check(z.gte(AMOUNT_MIN_CENTS), z.lte(MAX_EXPENSE_CENTS)),
  description: z.nullable(WireString),
});

export function isCanonicalUuid(value: string): boolean {
  return CANONICAL_UUID.test(value);
}

function assertDescriptionText(description: string): void {
  if (description !== description.trim()) {
    throw new E2eeError("malformed", "vendor charge description must be trimmed");
  }
  let scalars = 0;
  for (const char of description) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0 || (code >= 0xd800 && code <= 0xdfff)) {
      throw new E2eeError("malformed", "vendor charge description contains NUL or a lone surrogate");
    }
    scalars += 1;
  }
  if (scalars < 1 || scalars > DESCRIPTION_MAX_SCALARS) {
    throw new E2eeError("malformed", "vendor charge description must be 1 to 160 scalars");
  }
}

function checkedValue(input: { v: unknown; amountCents: unknown; description: unknown }): VendorChargeV1 {
  if (input.v !== 1) throw new E2eeError("unsupported", "vendor charge value version is not supported");
  const fields = capsuleFields(VendorValueFields, input, "vendor charge");
  if (fields.description !== null) assertDescriptionText(fields.description);
  return { v: 1, amountCents: fields.amountCents, description: fields.description };
}

function chargeAad(userId: string, id: string, generation: number): Uint8Array {
  return encodeFields("vendor-charge", [userId, id, generation]);
}

function assertScope(userId: string, id: string, generation: number): void {
  if (!isCanonicalUuid(userId) || !isCanonicalUuid(id)) {
    throw new E2eeError("malformed", "vendor charge user and charge ids must be canonical lowercase uuids");
  }
  if (!Number.isSafeInteger(generation) || generation < 1 || generation > MAX_INT4) {
    throw new E2eeError("malformed", "vendor charge account generation must be a positive int4 counter");
  }
}

function decodeValueJson(bytes: Uint8Array): VendorChargeV1 {
  let raw: unknown;
  try {
    raw = JSON.parse(fromUtf8(bytes));
  } catch {
    throw new E2eeError("malformed", "vendor charge plaintext is not canonical JSON");
  }
  const record = canonicalRecord(raw, VALUE_KEYS, "vendor charge plaintext");
  return checkedValue({ v: record.v, amountCents: record.amountCents, description: record.description });
}

export async function sealVendorCharge(input: {
  account: UnlockedAccount;
  id: string;
  value: VendorChargeV1;
}): Promise<Uint8Array> {
  const { userId, generation, vendorDataKey } = input.account;
  assertScope(userId, input.id, generation);
  const canonical = utf8(JSON.stringify(checkedValue(input.value)));
  if (canonical.length + AEAD_OVERHEAD_BYTES > VENDOR_CHARGE_CT_MAX_BYTES) {
    throw new E2eeError("malformed", "vendor charge ciphertext would exceed 1024 bytes");
  }
  return aeadSeal(vendorDataKey, canonical, chargeAad(userId, input.id, generation));
}

export async function openVendorCharge(input: {
  account: UnlockedAccount;
  id: string;
  generation: number;
  ct: Uint8Array;
}): Promise<VendorChargeV1> {
  const { userId, vendorDataKey } = input.account;
  assertScope(userId, input.id, input.generation);
  if (input.ct.length < VENDOR_CHARGE_CT_MIN_BYTES || input.ct.length > VENDOR_CHARGE_CT_MAX_BYTES) {
    throw new E2eeError("malformed", "vendor charge ciphertext length is out of bounds");
  }
  const plaintext = await aeadOpen(vendorDataKey, input.ct, chargeAad(userId, input.id, input.generation));
  return decodeValueJson(plaintext);
}
