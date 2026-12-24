import { z } from "zod/mini";
import {
  VENDOR_CHARGE_CT_MAX_BYTES,
  VENDOR_CHARGE_CT_MIN_BYTES,
  isCanonicalUuid,
} from "@/settlements/infrastructure/charge-format";
import type { ValidationResult } from "@/shared/kernel/result";
import type { VendorChargeStatus } from "@/settlements/domain/charge";
import type { WireIssue } from "@/shared/kernel/wire";
import { CanonicalTimestamp } from "@/shared/kernel/timestamps";
import { decodeWire, pgByteaWithin, rejectAt, type Path, WireBool, WireString } from "@/shared/kernel/wire";

const CHARGE_STATUSES: readonly VendorChargeStatus[] = ["pending", "received"];
const MAX_INT4 = 2147483647;

const VendorUuid = WireString.check(z.refine(isCanonicalUuid));

function int4(min: number) {
  return z.int().check(z.gte(min), z.lte(MAX_INT4));
}

const ChargeSchema = z
  .strictObject({
    id: VendorUuid,
    userId: VendorUuid,
    generation: int4(1),
    ct: pgByteaWithin(VENDOR_CHARGE_CT_MIN_BYTES, VENDOR_CHARGE_CT_MAX_BYTES),
    status: z.enum(CHARGE_STATUSES),
    createdAt: CanonicalTimestamp,
    confirmedAt: z.nullable(CanonicalTimestamp),
  })
  .check(
    z.refine((charge) => (charge.status === "pending") === (charge.confirmedAt === null), {
      path: ["confirmedAt"],
    }),
  );

const CreatedCursor = z.nullable(z.strictObject({ createdAt: CanonicalTimestamp, id: VendorUuid }));
const ConfirmedCursor = z.nullable(z.strictObject({ confirmedAt: CanonicalTimestamp, id: VendorUuid }));

const ChargesPageSchema = z.pipe(
  z.strictObject({
    charges: z.array(ChargeSchema),
    nextCursor: CreatedCursor,
    complete: WireBool,
    total: int4(0),
    receivedCount: int4(0),
  }),
  z.transform((page, ctx) => {
    if (page.complete) {
      if (page.nextCursor !== null) return rejectAt(ctx, ["complete"]);
    } else {
      const last = page.charges[page.charges.length - 1];
      if (page.nextCursor === null || last === undefined) return rejectAt(ctx, ["complete"]);
      if (page.nextCursor.createdAt !== last.createdAt || page.nextCursor.id !== last.id) {
        return rejectAt(ctx, ["nextCursor"]);
      }
    }
    return page;
  }),
);

const DayPageSchema = z.pipe(
  z.strictObject({
    charges: z.array(ChargeSchema),
    nextCursor: ConfirmedCursor,
    complete: WireBool,
  }),
  z.transform((page, ctx) => {
    const firstPending = page.charges.findIndex((charge) => charge.status !== "received");
    if (firstPending !== -1) return rejectAt(ctx, ["charges", firstPending, "status"]);
    if (page.complete) {
      if (page.nextCursor !== null) return rejectAt(ctx, ["complete"]);
    } else {
      const last = page.charges[page.charges.length - 1];
      if (page.nextCursor === null || last === undefined) return rejectAt(ctx, ["complete"]);
      if (page.nextCursor.confirmedAt !== last.confirmedAt || page.nextCursor.id !== last.id) {
        return rejectAt(ctx, ["nextCursor"]);
      }
    }
    return page;
  }),
);

export type ChargeWire = z.output<typeof ChargeSchema>;
export type VendorChargeDayCursor = NonNullable<z.output<typeof ConfirmedCursor>>;
export type SealedVendorChargePage = z.output<typeof ChargesPageSchema>;
export type SealedVendorChargeDayPage = z.output<typeof DayPageSchema>;

export function decodeVendorCharge(raw: unknown, path: Path = []): ValidationResult<ChargeWire, WireIssue> {
  return decodeWire(ChargeSchema, raw, path);
}

export function decodeVendorChargesPage(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedVendorChargePage, WireIssue> {
  return decodeWire(ChargesPageSchema, raw, path);
}

export function decodeVendorDayPage(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedVendorChargeDayPage, WireIssue> {
  return decodeWire(DayPageSchema, raw, path);
}
