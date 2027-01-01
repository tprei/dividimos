import type {
  InviteLink,
  InvitePreview,
  LedgerClaimCapability,
  IssuedLedgerClaim,
  RevokedLedgerClaim,
} from "@/groups/domain/invitation";
import { InviteProfileWireSchema } from "@/groups/infrastructure/group-profile-wire";
import {
  WireId,
  WireString,
  WireInt,
  type Path,
  type WireIssue,
  decodeWire,
  WireBool,
  PgByteaHex,
} from "@/shared/kernel/wire";
import type { ValidationResult } from "@/shared/kernel/result";
import * as z from "zod/mini";

const InviteLinkSchema = z.strictObject({
  groupId: WireId,
  token: WireId,
  expiresAt: z.nullable(WireString),
  maxUses: z.nullable(WireInt),
}) satisfies z.ZodMiniType<InviteLink>;

export function decodeInviteLink(raw: unknown, path: Path = []): ValidationResult<InviteLink, WireIssue> {
  return decodeWire(InviteLinkSchema, raw, path);
}

const InvitePreviewSchema = z.strictObject({
  memberCount: z.nullable(WireInt),
  creatorName: z.nullable(WireString),
  valid: WireBool,
  groupId: z.nullable(WireId),
  currentEpoch: z.nullable(WireInt.check(z.gte(1))),
  sealedKeyring: z.nullable(PgByteaHex),
  profilePreview: InviteProfileWireSchema,
}) satisfies z.ZodMiniType<InvitePreview>;

export function decodeInvitePreview(raw: unknown, path: Path = []): ValidationResult<InvitePreview, WireIssue> {
  return decodeWire(InvitePreviewSchema, raw, path);
}

const LedgerClaimCapabilitySchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("not_found") }),
  z.strictObject({ status: z.literal("already_claimed") }),
  z.strictObject({
    status: z.literal("ready"),
    guestId: WireId,
    versionNo: WireInt.check(z.gte(1)),
    groupId: WireId,
    currentEpoch: WireInt.check(z.gte(1)),
    sealedKeyring: PgByteaHex,
    sealedPreview: PgByteaHex,
    billCount: z.optional(WireInt.check(z.gte(0))),
    changedAtSeq: z.optional(WireInt.check(z.gte(1))),
  }),
]) satisfies z.ZodMiniType<LedgerClaimCapability>;

export function decodeLedgerClaimCapability(
  raw: unknown,
  path: Path = [],
): ValidationResult<LedgerClaimCapability, WireIssue> {
  return decodeWire(LedgerClaimCapabilitySchema, raw, path);
}

const IssuedLedgerClaimSchema = z.strictObject({
  token: WireString.check(z.regex(/^gst[12]_[A-Za-z0-9_-]{43}$/)),
  expiresAt: WireString.check(z.refine((value) => Number.isFinite(Date.parse(value)))),
}) satisfies z.ZodMiniType<IssuedLedgerClaim>;

export function decodeIssuedLedgerClaim(raw: unknown, path: Path = []): ValidationResult<IssuedLedgerClaim, WireIssue> {
  return decodeWire(IssuedLedgerClaimSchema, raw, path);
}

const RevokedLedgerClaimSchema = z.strictObject({
  guestId: WireId,
}) satisfies z.ZodMiniType<RevokedLedgerClaim>;

export function decodeRevokedLedgerClaim(
  raw: unknown,
  path: Path = [],
): ValidationResult<RevokedLedgerClaim, WireIssue> {
  return decodeWire(RevokedLedgerClaimSchema, raw, path);
}
