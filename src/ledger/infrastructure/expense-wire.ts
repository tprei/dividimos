import type {
  ExpenseItemPayload,
  ParticipantRef,
  DivisionMethod,
  ExpensePayload,
} from "@/ledger/domain/expense-record";
import { isItemIconKey } from "../domain/item-icon-key";
import { WireString, WireInt, WireId, type Path, type WireIssue, decodeWire } from "@/shared/kernel/wire";
import type { ValidationResult } from "@/shared/kernel/result";
import * as z from "zod/mini";

export const ExpenseItemPayloadSchema = z.pipe(
  z.strictObject({
    description: WireString,
    quantityMilliunits: WireInt,
    unitPriceCents: WireInt,
    totalPriceCents: WireInt,
    icon: z.optional(z.custom<string>(isItemIconKey)),
  }),
  z.transform(({ icon, ...item }) => (icon === undefined ? item : { ...item, icon })),
) satisfies z.ZodMiniType<ExpenseItemPayload>;

export const ParticipantRefSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("user"), userId: WireId }),
  z.strictObject({
    kind: z.literal("guest"),
    guestId: z.nullable(WireId),
    displayName: WireString,
  }),
]) satisfies z.ZodMiniType<ParticipantRef>;

export const ExpensePayerPayloadSchema = z.strictObject({
  participantIndex: WireInt,
  amountCents: WireInt,
});

export const ExpenseItemAssignmentPayloadSchema = z.strictObject({
  itemIndex: WireInt,
  participantIndex: WireInt,
  amountCents: WireInt,
});

const SPLIT_METHODS: readonly DivisionMethod[] = ["equal", "percentage", "fixed"];

export const ExpensePayloadSchema = z.pipe(
  z.strictObject({
    items: z.array(ExpenseItemPayloadSchema),
    participants: z.array(ParticipantRefSchema),
    shares: z.array(WireInt),
    payers: z.array(ExpensePayerPayloadSchema),
    itemAssignments: z.nullable(z.array(ExpenseItemAssignmentPayloadSchema)),
    // Versions written before the method was recorded have no key at all, and
    // the server sends null when it does not apply, so both mean "not stated".
    splitMethod: z.optional(z.nullable(z.enum(SPLIT_METHODS))),
  }),
  z.transform(({ splitMethod, ...payload }) => ({ ...payload, splitMethod: splitMethod ?? null })),
) satisfies z.ZodMiniType<ExpensePayload>;

export function decodeExpensePayload(
  raw: unknown,
  path: Path = [],
): ValidationResult<ExpensePayload, WireIssue> {
  return decodeWire(ExpensePayloadSchema, raw, path);
}

