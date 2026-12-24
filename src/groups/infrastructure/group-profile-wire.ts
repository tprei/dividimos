import { z } from "zod/mini";
import type { ValidationResult } from "@/shared/kernel/result";
import {
  GROUP_PHOTO_CT_MAX_BYTES,
  GROUP_PROFILE_CT_MAX_BYTES,
  INVITE_PROFILE_CT_MAX_BYTES,
} from "@/groups/infrastructure/group-profile-format";
import { type GroupProfileWire } from "../domain/group-profile";
import { decodeWire, pgByteaWithin, type Path, WireInt } from "@/shared/kernel/wire";
import type { WireIssue } from "@/shared/kernel/wire";

const POSTGRES_INTEGER_MAX = 2147483647;
const ProfileCounter = WireInt.check(z.gte(1), z.lte(POSTGRES_INTEGER_MAX));

export const GroupProfileWireSchema = z.nullable(
  z.strictObject({
    epoch: ProfileCounter,
    revision: ProfileCounter,
    ct: pgByteaWithin(1, GROUP_PROFILE_CT_MAX_BYTES),
  }),
) satisfies z.ZodMiniType<GroupProfileWire | null>;

export const InviteProfileWireSchema = z.nullable(
  z.strictObject({
    epoch: ProfileCounter,
    revision: ProfileCounter,
    ct: pgByteaWithin(1, INVITE_PROFILE_CT_MAX_BYTES),
  }),
) satisfies z.ZodMiniType<GroupProfileWire | null>;

const GroupPhotoCtSchema = z.nullable(pgByteaWithin(1, GROUP_PHOTO_CT_MAX_BYTES));

export function decodeGroupProfileWire(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupProfileWire | null, WireIssue> {
  return decodeWire(GroupProfileWireSchema, raw, path);
}

/** An invite preview carries the photo inline, so it is bounded like the stored invite capsule. */
export function decodeInviteProfileWire(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupProfileWire | null, WireIssue> {
  return decodeWire(InviteProfileWireSchema, raw, path);
}

export function decodeGroupPhotoCt(raw: unknown): ValidationResult<string | null, WireIssue> {
  return decodeWire(GroupPhotoCtSchema, raw, []);
}
