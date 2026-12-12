import type { ValidationResult } from "@/lib/expense-money";
import {
  GROUP_PHOTO_CT_MAX_BYTES,
  GROUP_PROFILE_CT_MAX_BYTES,
  INVITE_PROFILE_CT_MAX_BYTES,
  type GroupProfileWire,
} from "@/lib/e2ee/group-profile";
import { exactKeys, fail, int, isRecord, ok, pgBytea, type Path } from "@/lib/ledger/decode-expense";
import type { WireIssue } from "@/types/ledger";

const POSTGRES_INTEGER_MAX = 2147483647;

function positiveInteger(val: unknown, path: Path): ValidationResult<number, WireIssue> {
  const value = int(val, path);
  return value.ok && value.value >= 1 && value.value <= POSTGRES_INTEGER_MAX ? value : fail(path);
}

function boundedBytea(val: unknown, path: Path, maxBytes: number): ValidationResult<string, WireIssue> {
  const bytea = pgBytea(val, path);
  return bytea.ok && bytea.value.length <= 2 + 2 * maxBytes ? bytea : fail(path);
}

function decodeProfileWire(
  raw: unknown,
  path: Path,
  maxBytes: number,
): ValidationResult<GroupProfileWire | null, WireIssue> {
  if (raw === null) return ok(null);
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ["ct", "epoch", "revision"], path);
  if (!keys.ok) return keys;
  const epoch = positiveInteger(raw.epoch, [...path, "epoch"]);
  if (!epoch.ok) return epoch;
  const revision = positiveInteger(raw.revision, [...path, "revision"]);
  if (!revision.ok) return revision;
  const ct = boundedBytea(raw.ct, [...path, "ct"], maxBytes);
  if (!ct.ok) return ct;
  return ok({ epoch: epoch.value, revision: revision.value, ct: ct.value });
}

export function decodeGroupProfileWire(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupProfileWire | null, WireIssue> {
  return decodeProfileWire(raw, path, GROUP_PROFILE_CT_MAX_BYTES);
}

/** An invite preview carries the photo inline, so it is bounded like the stored invite capsule. */
export function decodeInviteProfileWire(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupProfileWire | null, WireIssue> {
  return decodeProfileWire(raw, path, INVITE_PROFILE_CT_MAX_BYTES);
}

export function decodeGroupPhotoCt(raw: unknown): ValidationResult<string | null, WireIssue> {
  if (raw === null) return ok(null);
  return boundedBytea(raw, [], GROUP_PHOTO_CT_MAX_BYTES);
}
