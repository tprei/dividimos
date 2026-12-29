import * as z from "zod/mini";
import type { ValidationResult } from "@/shared/kernel/result";
import { decodeWire, PgByteaBytes, WireString, type WireIssue } from "@/shared/kernel/wire";

const RoomWordsSetSchema = z.strictObject({ expiresAt: WireString });
const RoomWordsFoundSchema = z.strictObject({ inviteCt: z.nullable(PgByteaBytes) });

export function decodeRoomWordsSet(raw: unknown): ValidationResult<{ expiresAt: string }, WireIssue> {
  return decodeWire(RoomWordsSetSchema, raw, []);
}

export function decodeRoomWordsFound(raw: unknown): ValidationResult<{ inviteCt: Uint8Array | null }, WireIssue> {
  return decodeWire(RoomWordsFoundSchema, raw, []);
}
