import * as z from "zod/mini";
import {
  MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS,
  MAX_EXPENSE_SOURCE_MERCHANT_NAME_CODE_POINTS,
  MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS,
} from "@/ledger/domain/expense-limits";
import { MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { parseDiscountCents } from "@/shared/kernel/discount";
import { type ValidationResult } from "@/shared/kernel/result";
import { MAX_EXPENSE_QUANTITY_MILLIUNITS } from "@/shared/kernel/quantity";
import { issuePath, rejectAt, WireBool, WireString } from "@/shared/kernel/wire";
import type {
  ContentV1Item,
  ExpenseContent,
  FactIssue,
  FactPath,
  MoneyV1,
  ParticipantV1,
  SettlementBillV1,
  SettlementMoneyV1,
} from "@/ledger/domain/facts";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ICON_KEY_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
const OCCURRED_ON_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const MAX_PARTICIPANTS = 50;
export const MAX_GUEST_DISPLAY_NAME_CODE_POINTS = 80;
const MAX_ITEMS = 100;
const MAX_ITEM_ASSIGNMENTS = 5000;
const MAX_SERVICE_FEE_BASIS_POINTS = 10_000;

const SPLIT_METHODS = ["equal", "percentage", "fixed"] as const;

function ok<T>(value: T): ValidationResult<T, FactIssue> {
  return { ok: true, value };
}

function fail<T>(path: FactPath): ValidationResult<T, FactIssue> {
  return { ok: false, issue: { code: "invalid_fact", path } };
}

function decodeFact<S extends z.ZodMiniType>(
  schema: S,
  raw: unknown,
): ValidationResult<z.output<S>, FactIssue> {
  const result = schema.safeParse(raw);
  return result.success ? ok(result.data) : fail(issuePath(result.error.issues[0], []));
}

export function codePoints(text: string): number {
  return Array.from(text).length;
}

function calendarDayIsValid(occurredOn: string): boolean {
  const year = Number(occurredOn.slice(0, 4));
  const month = Number(occurredOn.slice(5, 7));
  const day = Number(occurredOn.slice(8, 10));
  if (month < 1 || month > 12 || day < 1) return false;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= daysInMonth;
}

function lineTotalCents(quantityMilliunits: number, unitPriceCents: number): number {
  return Number((BigInt(quantityMilliunits) * BigInt(unitPriceCents) + BigInt(500)) / BigInt(1000));
}

const Uuid = WireString.check(z.regex(UUID_PATTERN));

const intIn = (min: number, max: number) => z.int().check(z.gte(min), z.lte(max));

const ParticipantV1Schema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("user"), userId: Uuid }),
  z.strictObject({
    kind: z.literal("guest"),
    guestId: Uuid,
    displayName: WireString.check(
      z.refine((displayName) => {
        const length = codePoints(displayName.trim());
        return length >= 1 && length <= MAX_GUEST_DISPLAY_NAME_CODE_POINTS;
      }),
    ),
  }),
]) satisfies z.ZodMiniType<ParticipantV1>;

function moneyInvariants(money: MoneyV1, ctx: z.core.ParsePayload): MoneyV1 {
  const seenIds = new Set<string>();
  for (let i = 0; i < money.participants.length; i++) {
    const participant = money.participants[i];
    const id = participant.kind === "user" ? participant.userId : participant.guestId;
    const idKey = participant.kind === "user" ? "userId" : "guestId";
    if (seenIds.has(id)) return rejectAt(ctx, ["participants", i, idKey]);
    seenIds.add(id);
  }
  const shareTotal = money.shares.reduce((total, share) => total + share, 0);
  if (money.shares.length !== money.participants.length || shareTotal !== money.totalCents) {
    return rejectAt(ctx, ["shares"]);
  }
  const seenPayerIndexes = new Set<number>();
  for (let i = 0; i < money.payers.length; i++) {
    const { participantIndex } = money.payers[i];
    const invalid =
      participantIndex > money.participants.length - 1 ||
      money.participants[participantIndex].kind !== "user" ||
      seenPayerIndexes.has(participantIndex);
    if (invalid) return rejectAt(ctx, ["payers", i, "participantIndex"]);
    seenPayerIndexes.add(participantIndex);
  }
  const payerTotal = money.payers.reduce((total, payer) => total + payer.amountCents, 0);
  if (payerTotal !== money.totalCents) return rejectAt(ctx, ["payers"]);
  if (money.assignmentRoomId !== null && money.expenseType !== "itemized") {
    return rejectAt(ctx, ["assignmentRoomId"]);
  }
  return money;
}

const MoneyV1Schema = z.pipe(
  z.strictObject({
    v: z.literal(1),
    expenseType: z.enum(["itemized", "single_amount"]),
    totalCents: intIn(1, MAX_EXPENSE_CENTS),
    participants: z.pipe(
      z.custom<unknown[]>(Array.isArray).check(z.minLength(1), z.maxLength(MAX_PARTICIPANTS)),
      z.array(ParticipantV1Schema),
    ),
    shares: z.array(intIn(0, MAX_EXPENSE_CENTS)),
    payers: z.array(
      z.strictObject({
        participantIndex: z.int().check(z.gte(0)),
        amountCents: intIn(1, MAX_EXPENSE_CENTS),
      }),
    ),
    assignmentRoomId: z.nullable(Uuid),
  }),
  z.transform(moneyInvariants),
) satisfies z.ZodMiniType<MoneyV1>;

export function encodeMoneyV1(money: MoneyV1): string {
  return JSON.stringify({
    v: money.v,
    expenseType: money.expenseType,
    totalCents: money.totalCents,
    participants: money.participants.map((participant): Record<string, string> =>
      participant.kind === "user"
        ? { kind: participant.kind, userId: participant.userId }
        : {
            kind: participant.kind,
            guestId: participant.guestId,
            displayName: participant.displayName,
          },
    ),
    shares: money.shares,
    payers: money.payers.map((payer) => ({
      participantIndex: payer.participantIndex,
      amountCents: payer.amountCents,
    })),
    assignmentRoomId: money.assignmentRoomId,
  });
}

const ContentV1ItemSchema = z
  .strictObject({
    description: WireString.check(
      z.refine(
        (description) =>
          description.trim().length > 0 &&
          codePoints(description) <= MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS,
      ),
    ),
    quantityMilliunits: intIn(1, MAX_EXPENSE_QUANTITY_MILLIUNITS),
    unitPriceCents: intIn(1, MAX_EXPENSE_CENTS),
    totalPriceCents: intIn(1, MAX_EXPENSE_CENTS),
    icon: z.nullable(WireString.check(z.regex(ICON_KEY_PATTERN))),
  })
  .check(
    z.refine(
      (item) => lineTotalCents(item.quantityMilliunits, item.unitPriceCents) === item.totalPriceCents,
      { path: ["totalPriceCents"] },
    ),
  ) satisfies z.ZodMiniType<ContentV1Item>;

function contentInvariants(content: ExpenseContent, ctx: z.core.ParsePayload): ExpenseContent {
  if (content.v === 2) {
    const itemsCents = content.items.reduce((sum, item) => sum + item.totalPriceCents, 0);
    if (!parseDiscountCents(content.discountCents, itemsCents).ok) return rejectAt(ctx, ["discountCents"]);
  }
  if (content.itemAssignments === null) return content;
  const seenPairs = new Set<string>();
  for (let i = 0; i < content.itemAssignments.length; i++) {
    const { itemIndex, participantIndex } = content.itemAssignments[i];
    if (itemIndex > content.items.length - 1) {
      return rejectAt(ctx, ["itemAssignments", i, "itemIndex"]);
    }
    const pair = `${itemIndex}:${participantIndex}`;
    if (seenPairs.has(pair)) return rejectAt(ctx, ["itemAssignments", i, "itemIndex"]);
    seenPairs.add(pair);
  }
  return content;
}

const contentFields = {
  title: WireString.check(
    z.refine(
      (title) =>
        title.trim().length > 0 && codePoints(title.trim()) <= MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS,
    ),
  ),
  merchantName: z.nullable(
    WireString.check(
      z.refine(
        (merchantName) =>
          merchantName.trim().length > 0 &&
          codePoints(merchantName) <= MAX_EXPENSE_SOURCE_MERCHANT_NAME_CODE_POINTS,
      ),
    ),
  ),
  occurredOn: WireString.check(z.regex(OCCURRED_ON_PATTERN), z.refine(calendarDayIsValid)),
  serviceFeeBasisPoints: intIn(0, MAX_SERVICE_FEE_BASIS_POINTS),
  fixedFeeCents: intIn(0, MAX_EXPENSE_CENTS),
  items: z.pipe(
    z.custom<unknown[]>(Array.isArray).check(z.maxLength(MAX_ITEMS)),
    z.array(ContentV1ItemSchema),
  ),
  itemAssignments: z.nullable(
    z.pipe(
      z.custom<unknown[]>(Array.isArray).check(z.maxLength(MAX_ITEM_ASSIGNMENTS)),
      z.array(
        z.strictObject({
          itemIndex: z.int().check(z.gte(0)),
          participantIndex: intIn(0, MAX_PARTICIPANTS - 1),
          amountCents: intIn(0, MAX_EXPENSE_CENTS),
        }),
      ),
    ),
  ),
  splitMethod: z.nullable(z.enum(SPLIT_METHODS)),
};

const ExpenseContentSchema = z.pipe(
  z.discriminatedUnion("v", [
    z.strictObject({ v: z.literal(1), ...contentFields }),
    z.strictObject({ v: z.literal(2), ...contentFields, discountCents: intIn(1, MAX_EXPENSE_CENTS) }),
  ]),
  z.transform(contentInvariants),
) satisfies z.ZodMiniType<ExpenseContent>;

export function encodeContent(content: ExpenseContent): string {
  return JSON.stringify({
    v: content.v,
    title: content.title,
    merchantName: content.merchantName,
    occurredOn: content.occurredOn,
    serviceFeeBasisPoints: content.serviceFeeBasisPoints,
    fixedFeeCents: content.fixedFeeCents,
    ...(content.v === 2 ? { discountCents: content.discountCents } : {}),
    items: content.items.map((item) => ({
      description: item.description,
      quantityMilliunits: item.quantityMilliunits,
      unitPriceCents: item.unitPriceCents,
      totalPriceCents: item.totalPriceCents,
      icon: item.icon,
    })),
    itemAssignments:
      content.itemAssignments === null
        ? null
        : content.itemAssignments.map((row) => ({
            itemIndex: row.itemIndex,
            participantIndex: row.participantIndex,
            amountCents: row.amountCents,
          })),
    splitMethod: content.splitMethod,
  });
}

const SettlementMoneyV1Schema = z.strictObject({
  v: z.literal(1),
  amountCents: intIn(1, MAX_EXPENSE_CENTS),
  allowOverpay: WireBool,
}) satisfies z.ZodMiniType<SettlementMoneyV1>;

export function encodeSettlementMoneyV1(money: SettlementMoneyV1): string {
  return JSON.stringify({
    v: money.v,
    amountCents: money.amountCents,
    allowOverpay: money.allowOverpay,
  });
}

const SettlementBillV1Schema = z.strictObject({
  v: z.literal(1),
  expenseId: Uuid,
}) satisfies z.ZodMiniType<SettlementBillV1>;

export function encodeSettlementBillV1(bill: SettlementBillV1): string {
  return JSON.stringify({ v: bill.v, expenseId: bill.expenseId });
}

function parseMoneyV1(json: string): ValidationResult<MoneyV1, FactIssue> {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return fail([]);
  }
  return decodeFact(MoneyV1Schema, raw);
}

function parseContent(json: string): ValidationResult<ExpenseContent, FactIssue> {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return fail([]);
  }
  return decodeFact(ExpenseContentSchema, raw);
}

function parseSettlementMoneyV1(json: string): ValidationResult<SettlementMoneyV1, FactIssue> {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return fail([]);
  }
  return decodeFact(SettlementMoneyV1Schema, raw);
}

function parseSettlementBillV1(json: string): ValidationResult<SettlementBillV1, FactIssue> {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return fail([]);
  }
  return decodeFact(SettlementBillV1Schema, raw);
}

function canonical<T>(
  json: string,
  parse: (text: string) => ValidationResult<T, FactIssue>,
  encode: (value: T) => string,
): ValidationResult<T, FactIssue> {
  const parsed = parse(json);
  if (!parsed.ok) return parsed;
  return encode(parsed.value) === json ? parsed : fail([]);
}

export function decodeMoneyV1(json: string): ValidationResult<MoneyV1, FactIssue> {
  return canonical(json, parseMoneyV1, encodeMoneyV1);
}

export function decodeContent(json: string): ValidationResult<ExpenseContent, FactIssue> {
  return canonical(json, parseContent, encodeContent);
}

export function decodeSettlementMoneyV1(json: string): ValidationResult<SettlementMoneyV1, FactIssue> {
  return canonical(json, parseSettlementMoneyV1, encodeSettlementMoneyV1);
}

export function decodeSettlementBillV1(json: string): ValidationResult<SettlementBillV1, FactIssue> {
  return canonical(json, parseSettlementBillV1, encodeSettlementBillV1);
}
