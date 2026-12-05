import {
  VENDOR_CHARGE_CT_MAX_BYTES,
  VENDOR_CHARGE_CT_MIN_BYTES,
  isCanonicalUuid,
} from "@/lib/e2ee/vendor-charge";
import type { ValidationResult } from "@/lib/expense-money";
import type { PageCursor, VendorChargeStatus, WireIssue } from "@/types/ledger";
import { canonicalizeTimestamp } from "./decode";
import { arrayOf, bool, exactKeys, fail, isRecord, ok, oneOf, type Path, pgBytea } from "./decode-expense";

export type ChargeWire = {
  id: string;
  userId: string;
  generation: number;
  ct: string;
  status: VendorChargeStatus;
  createdAt: string;
  confirmedAt: string | null;
};

export type VendorChargeDayCursor = { confirmedAt: string; id: string };

export type SealedVendorChargePage = {
  charges: ChargeWire[];
  nextCursor: PageCursor | null;
  complete: boolean;
  total: number;
  receivedCount: number;
};

export type SealedVendorChargeDayPage = {
  charges: ChargeWire[];
  nextCursor: VendorChargeDayCursor | null;
  complete: boolean;
};

const CHARGE_KEYS = ["id", "userId", "generation", "ct", "status", "createdAt", "confirmedAt"] as const;
const PAGE_KEYS = ["charges", "nextCursor", "complete", "total", "receivedCount"] as const;
const DAY_PAGE_KEYS = ["charges", "nextCursor", "complete"] as const;
const CHARGE_STATUSES = ["pending", "received"] as const;
const MAX_INT4 = 2147483647;

function uuid(val: unknown, path: Path): ValidationResult<string, WireIssue> {
  if (typeof val === "string" && isCanonicalUuid(val)) return ok(val);
  return fail(path);
}

function int4(val: unknown, path: Path, min: number): ValidationResult<number, WireIssue> {
  if (typeof val === "number" && Number.isSafeInteger(val) && val >= min && val <= MAX_INT4) return ok(val);
  return fail(path);
}

function byteaBetween(val: unknown, path: Path, min: number, max: number): ValidationResult<string, WireIssue> {
  const bytea = pgBytea(val, path);
  if (!bytea.ok) return bytea;
  const length = (bytea.value.length - 2) / 2;
  if (length < min || length > max) return fail(path);
  return ok(bytea.value);
}

function decodeCursor(raw: unknown, path: Path, timeKey: "createdAt"): ValidationResult<PageCursor | null, WireIssue>;
function decodeCursor(
  raw: unknown,
  path: Path,
  timeKey: "confirmedAt",
): ValidationResult<VendorChargeDayCursor | null, WireIssue>;
function decodeCursor(
  raw: unknown,
  path: Path,
  timeKey: "createdAt" | "confirmedAt",
): ValidationResult<PageCursor | VendorChargeDayCursor | null, WireIssue> {
  if (raw === null) return ok(null);
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, [timeKey, "id"], path);
  if (!keys.ok) return keys;
  const time = canonicalizeTimestamp(raw[timeKey], [...path, timeKey]);
  if (!time.ok) return time;
  const id = uuid(raw.id, [...path, "id"]);
  if (!id.ok) return id;
  return timeKey === "createdAt"
    ? ok({ createdAt: time.value, id: id.value })
    : ok({ confirmedAt: time.value, id: id.value });
}

export function decodeSealedVendorCharge(raw: unknown, path: Path = []): ValidationResult<ChargeWire, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, CHARGE_KEYS, path);
  if (!keys.ok) return keys;
  const id = uuid(raw.id, [...path, "id"]);
  if (!id.ok) return id;
  const userId = uuid(raw.userId, [...path, "userId"]);
  if (!userId.ok) return userId;
  const generation = int4(raw.generation, [...path, "generation"], 1);
  if (!generation.ok) return generation;
  const ct = byteaBetween(raw.ct, [...path, "ct"], VENDOR_CHARGE_CT_MIN_BYTES, VENDOR_CHARGE_CT_MAX_BYTES);
  if (!ct.ok) return ct;
  const status = oneOf(raw.status, CHARGE_STATUSES, [...path, "status"]);
  if (!status.ok) return status;
  const createdAt = canonicalizeTimestamp(raw.createdAt, [...path, "createdAt"]);
  if (!createdAt.ok) return createdAt;
  const confirmedAt =
    raw.confirmedAt === null
      ? ok<string | null>(null)
      : canonicalizeTimestamp(raw.confirmedAt, [...path, "confirmedAt"]);
  if (!confirmedAt.ok) return confirmedAt;
  if ((status.value === "pending") !== (confirmedAt.value === null)) return fail([...path, "confirmedAt"]);
  return ok({
    id: id.value,
    userId: userId.value,
    generation: generation.value,
    ct: ct.value,
    status: status.value,
    createdAt: createdAt.value,
    confirmedAt: confirmedAt.value,
  });
}

export function decodeSealedVendorChargesPage(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedVendorChargePage, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, PAGE_KEYS, path);
  if (!keys.ok) return keys;
  const charges = arrayOf(raw.charges, [...path, "charges"], decodeSealedVendorCharge);
  if (!charges.ok) return charges;
  const nextCursor = decodeCursor(raw.nextCursor, [...path, "nextCursor"], "createdAt");
  if (!nextCursor.ok) return nextCursor;
  const complete = bool(raw.complete, [...path, "complete"]);
  if (!complete.ok) return complete;
  const total = int4(raw.total, [...path, "total"], 0);
  if (!total.ok) return total;
  const receivedCount = int4(raw.receivedCount, [...path, "receivedCount"], 0);
  if (!receivedCount.ok) return receivedCount;
  if (complete.value) {
    if (nextCursor.value !== null) return fail([...path, "complete"]);
  } else {
    const last = charges.value[charges.value.length - 1];
    if (nextCursor.value === null || last === undefined) return fail([...path, "complete"]);
    if (nextCursor.value.createdAt !== last.createdAt || nextCursor.value.id !== last.id) {
      return fail([...path, "nextCursor"]);
    }
  }
  return ok({
    charges: charges.value,
    nextCursor: nextCursor.value,
    complete: complete.value,
    total: total.value,
    receivedCount: receivedCount.value,
  });
}

export function decodeSealedVendorDayPage(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedVendorChargeDayPage, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, DAY_PAGE_KEYS, path);
  if (!keys.ok) return keys;
  const charges = arrayOf(raw.charges, [...path, "charges"], decodeSealedVendorCharge);
  if (!charges.ok) return charges;
  for (let i = 0; i < charges.value.length; i++) {
    if (charges.value[i].status !== "received") return fail([...path, "charges", i, "status"]);
  }
  const nextCursor = decodeCursor(raw.nextCursor, [...path, "nextCursor"], "confirmedAt");
  if (!nextCursor.ok) return nextCursor;
  const complete = bool(raw.complete, [...path, "complete"]);
  if (!complete.ok) return complete;
  if (complete.value) {
    if (nextCursor.value !== null) return fail([...path, "complete"]);
  } else {
    const last = charges.value[charges.value.length - 1];
    if (nextCursor.value === null || last === undefined) return fail([...path, "complete"]);
    if (nextCursor.value.confirmedAt !== last.confirmedAt || nextCursor.value.id !== last.id) {
      return fail([...path, "nextCursor"]);
    }
  }
  return ok({ charges: charges.value, nextCursor: nextCursor.value, complete: complete.value });
}
