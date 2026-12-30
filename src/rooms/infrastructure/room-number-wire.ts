import * as z from "zod/mini";
import type { ValidationResult } from "@/shared/kernel/result";
import { decodeWire, PgByteaBytes, WireInt, type WireIssue } from "@/shared/kernel/wire";

const RoomNumberSetSchema = z.strictObject({ lifetimeSeconds: WireInt });
const RoomNumberFoundSchema = z.strictObject({ inviteCt: z.nullable(PgByteaBytes) });

export function decodeRoomNumberSet(raw: unknown): ValidationResult<{ lifetimeSeconds: number }, WireIssue> {
  return decodeWire(RoomNumberSetSchema, raw, []);
}

export function decodeRoomNumberFound(raw: unknown): ValidationResult<{ inviteCt: Uint8Array | null }, WireIssue> {
  return decodeWire(RoomNumberFoundSchema, raw, []);
}
