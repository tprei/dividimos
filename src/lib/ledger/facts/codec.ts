import {
  MAX_EXPENSE_CENTS,
  MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS,
  MAX_EXPENSE_SOURCE_MERCHANT_NAME_CODE_POINTS,
  MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS,
  type ValidationResult,
} from "@/lib/expense-money";
import { MAX_EXPENSE_QUANTITY_MILLIUNITS } from "@/lib/expense-quantity";
import { isRecord } from "@/lib/ledger/decode-expense";
import type {
  ContentV1,
  ContentV1Item,
  ContentV1ItemAssignment,
  FactIssue,
  FactPath,
  MoneyV1,
  MoneyV1Payer,
  ParticipantV1,
  SettlementMoneyV1,
} from "./types";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ICON_KEY_PATTERN = /^[a-z][a-z0-9_]{0,31}$/;
const OCCURRED_ON_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const MAX_PARTICIPANTS = 50;
export const MAX_GUEST_DISPLAY_NAME_CODE_POINTS = 80;
const MAX_ITEMS = 100;
const MAX_ITEM_ASSIGNMENTS = 5000;
const MAX_SERVICE_FEE_BASIS_POINTS = 10_000;
const MAX_TOTAL_CENTS = 99_999_999;

const MONEY_KEYS = [
  "v",
  "expenseType",
  "totalCents",
  "participants",
  "shares",
  "payers",
  "assignmentRoomId",
] as const;

const USER_PARTICIPANT_KEYS = ["kind", "userId"] as const;
const GUEST_PARTICIPANT_KEYS = ["kind", "guestId", "displayName"] as const;

const PAYER_KEYS = ["participantIndex", "amountCents"] as const;

const CONTENT_KEYS = [
  "v",
  "title",
  "merchantName",
  "occurredOn",
  "serviceFeeBasisPoints",
  "fixedFeeCents",
  "items",
  "itemAssignments",
  "splitMethod",
] as const;

const CONTENT_ITEM_KEYS = [
  "description",
  "quantityMilliunits",
  "unitPriceCents",
  "totalPriceCents",
  "icon",
] as const;

const ITEM_ASSIGNMENT_KEYS = ["itemIndex", "participantIndex", "amountCents"] as const;

const SETTLEMENT_MONEY_KEYS = ["v", "amountCents", "allowOverpay"] as const;

const SPLIT_METHODS = ["equal", "percentage", "fixed"] as const;

function ok<T>(value: T): ValidationResult<T, FactIssue> {
  return { ok: true, value };
}

function fail<T>(path: FactPath): ValidationResult<T, FactIssue> {
  return { ok: false, issue: { code: "invalid_fact", path } };
}

function exactKeys(
  raw: Record<string, unknown>,
  expected: readonly string[],
  path: FactPath,
): ValidationResult<true, FactIssue> {
  for (let i = 0; i < expected.length; i++) {
    if (!(expected[i] in raw)) return fail([...path, expected[i]]);
  }
  const keys = Object.keys(raw);
  for (let i = 0; i < keys.length; i++) {
    if (!expected.includes(keys[i])) return fail([...path, keys[i]]);
  }
  return ok(true);
}

function intIn(
  value: unknown,
  min: number,
  max: number,
  path: FactPath,
): ValidationResult<number, FactIssue> {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max
    ? ok(value)
    : fail(path);
}

function canonicalUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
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

function decodeParticipantV1(
  raw: unknown,
  path: FactPath,
  seenUserIds: Set<string>,
  seenGuestIds: Set<string>,
): ValidationResult<ParticipantV1, FactIssue> {
  if (!isRecord(raw)) return fail(path);
  if (raw.kind === "user") {
    const keys = exactKeys(raw, USER_PARTICIPANT_KEYS, path);
    if (!keys.ok) return keys;
    if (!canonicalUuid(raw.userId)) return fail([...path, "userId"]);
    if (seenUserIds.has(raw.userId)) return fail([...path, "userId"]);
    seenUserIds.add(raw.userId);
    return ok({ kind: "user", userId: raw.userId });
  }
  if (raw.kind === "guest") {
    const keys = exactKeys(raw, GUEST_PARTICIPANT_KEYS, path);
    if (!keys.ok) return keys;
    if (!canonicalUuid(raw.guestId)) return fail([...path, "guestId"]);
    if (seenGuestIds.has(raw.guestId)) return fail([...path, "guestId"]);
    seenGuestIds.add(raw.guestId);
    if (typeof raw.displayName !== "string") return fail([...path, "displayName"]);
    const trimmed = raw.displayName.trim();
    const length = codePoints(trimmed);
    if (length < 1 || length > MAX_GUEST_DISPLAY_NAME_CODE_POINTS) {
      return fail([...path, "displayName"]);
    }
    return ok({ kind: "guest", guestId: raw.guestId, displayName: raw.displayName });
  }
  return fail([...path, "kind"]);
}

function parseMoneyV1(json: string): ValidationResult<MoneyV1, FactIssue> {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return fail([]);
  }
  if (!isRecord(raw)) return fail([]);
  const keys = exactKeys(raw, MONEY_KEYS, []);
  if (!keys.ok) return keys;

  if (raw.v !== 1) return fail(["v"]);
  if (raw.expenseType !== "itemized" && raw.expenseType !== "single_amount") {
    return fail(["expenseType"]);
  }
  const totalCents = intIn(raw.totalCents, 1, MAX_TOTAL_CENTS, ["totalCents"]);
  if (!totalCents.ok) return totalCents;
  if (!Array.isArray(raw.participants)) return fail(["participants"]);
  if (raw.participants.length < 1 || raw.participants.length > MAX_PARTICIPANTS) {
    return fail(["participants"]);
  }

  const seenIds = new Set<string>();
  const participants: ParticipantV1[] = [];
  for (let i = 0; i < raw.participants.length; i++) {
    const participant = decodeParticipantV1(raw.participants[i], ["participants", i], seenIds, seenIds);
    if (!participant.ok) return participant;
    participants.push(participant.value);
  }

  if (!Array.isArray(raw.shares)) return fail(["shares"]);
  if (raw.shares.length !== participants.length) return fail(["shares"]);
  const shares: number[] = [];
  let shareSum = 0;
  for (let i = 0; i < raw.shares.length; i++) {
    const share = intIn(raw.shares[i], 0, MAX_EXPENSE_CENTS, ["shares", i]);
    if (!share.ok) return share;
    shares.push(share.value);
    shareSum += share.value;
  }
  if (shareSum !== totalCents.value) return fail(["shares"]);

  if (!Array.isArray(raw.payers)) return fail(["payers"]);
  const seenPayerIndexes = new Set<number>();
  const payers: MoneyV1Payer[] = [];
  let payerSum = 0;
  for (let i = 0; i < raw.payers.length; i++) {
    const payer = raw.payers[i];
    const payerPath: FactPath = ["payers", i];
    if (!isRecord(payer)) return fail(payerPath);
    const payerKeys = exactKeys(payer, PAYER_KEYS, payerPath);
    if (!payerKeys.ok) return payerKeys;
    const participantIndex = intIn(payer.participantIndex, 0, participants.length - 1, [
      ...payerPath,
      "participantIndex",
    ]);
    if (!participantIndex.ok) return participantIndex;
    if (participants[participantIndex.value].kind !== "user") {
      return fail([...payerPath, "participantIndex"]);
    }
    if (seenPayerIndexes.has(participantIndex.value)) {
      return fail([...payerPath, "participantIndex"]);
    }
    seenPayerIndexes.add(participantIndex.value);
    const amountCents = intIn(payer.amountCents, 1, MAX_EXPENSE_CENTS, [
      ...payerPath,
      "amountCents",
    ]);
    if (!amountCents.ok) return amountCents;
    payers.push({ participantIndex: participantIndex.value, amountCents: amountCents.value });
    payerSum += amountCents.value;
  }
  if (payerSum !== totalCents.value) return fail(["payers"]);

  if (raw.assignmentRoomId !== null && !canonicalUuid(raw.assignmentRoomId)) {
    return fail(["assignmentRoomId"]);
  }
  if (raw.assignmentRoomId !== null && raw.expenseType !== "itemized") {
    return fail(["assignmentRoomId"]);
  }

  return ok({
    v: 1,
    expenseType: raw.expenseType,
    totalCents: totalCents.value,
    participants,
    shares,
    payers,
    assignmentRoomId: raw.assignmentRoomId,
  });
}

export function encodeContentV1(content: ContentV1): string {
  return JSON.stringify({
    v: content.v,
    title: content.title,
    merchantName: content.merchantName,
    occurredOn: content.occurredOn,
    serviceFeeBasisPoints: content.serviceFeeBasisPoints,
    fixedFeeCents: content.fixedFeeCents,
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

function decodeContentV1Item(raw: unknown, path: FactPath): ValidationResult<ContentV1Item, FactIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, CONTENT_ITEM_KEYS, path);
  if (!keys.ok) return keys;
  if (typeof raw.description !== "string") return fail([...path, "description"]);
  if (raw.description.trim().length === 0) return fail([...path, "description"]);
  if (codePoints(raw.description) > MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS) {
    return fail([...path, "description"]);
  }
  const quantityMilliunits = intIn(raw.quantityMilliunits, 1, MAX_EXPENSE_QUANTITY_MILLIUNITS, [
    ...path,
    "quantityMilliunits",
  ]);
  if (!quantityMilliunits.ok) return quantityMilliunits;
  const unitPriceCents = intIn(raw.unitPriceCents, 1, MAX_EXPENSE_CENTS, [...path, "unitPriceCents"]);
  if (!unitPriceCents.ok) return unitPriceCents;
  const totalPriceCents = intIn(raw.totalPriceCents, 1, MAX_EXPENSE_CENTS, [
    ...path,
    "totalPriceCents",
  ]);
  if (!totalPriceCents.ok) return totalPriceCents;
  if (lineTotalCents(quantityMilliunits.value, unitPriceCents.value) !== totalPriceCents.value) {
    return fail([...path, "totalPriceCents"]);
  }
  if (raw.icon !== null) {
    if (typeof raw.icon !== "string" || !ICON_KEY_PATTERN.test(raw.icon)) {
      return fail([...path, "icon"]);
    }
  }
  return ok({
    description: raw.description,
    quantityMilliunits: quantityMilliunits.value,
    unitPriceCents: unitPriceCents.value,
    totalPriceCents: totalPriceCents.value,
    icon: raw.icon,
  });
}

function decodeContentV1Assignment(
  raw: unknown,
  path: FactPath,
  itemCount: number,
  seenPairs: Set<string>,
): ValidationResult<ContentV1ItemAssignment, FactIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, ITEM_ASSIGNMENT_KEYS, path);
  if (!keys.ok) return keys;
  const itemIndex = intIn(raw.itemIndex, 0, itemCount - 1, [...path, "itemIndex"]);
  if (!itemIndex.ok) return itemIndex;
  const participantIndex = intIn(raw.participantIndex, 0, MAX_PARTICIPANTS - 1, [
    ...path,
    "participantIndex",
  ]);
  if (!participantIndex.ok) return participantIndex;
  const amountCents = intIn(raw.amountCents, 0, MAX_EXPENSE_CENTS, [...path, "amountCents"]);
  if (!amountCents.ok) return amountCents;
  const pairKey = `${itemIndex.value}:${participantIndex.value}`;
  if (seenPairs.has(pairKey)) return fail([...path, "itemIndex"]);
  seenPairs.add(pairKey);
  return ok({
    itemIndex: itemIndex.value,
    participantIndex: participantIndex.value,
    amountCents: amountCents.value,
  });
}

function parseContentV1(json: string): ValidationResult<ContentV1, FactIssue> {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return fail([]);
  }
  if (!isRecord(raw)) return fail([]);
  const keys = exactKeys(raw, CONTENT_KEYS, []);
  if (!keys.ok) return keys;

  if (raw.v !== 1) return fail(["v"]);
  if (typeof raw.title !== "string" || raw.title.trim().length === 0) return fail(["title"]);
  if (codePoints(raw.title.trim()) > MAX_EXPENSE_SOURCE_TITLE_CODE_POINTS) return fail(["title"]);
  if (raw.merchantName !== null) {
    if (
      typeof raw.merchantName !== "string" ||
      raw.merchantName.trim().length === 0 ||
      codePoints(raw.merchantName) > MAX_EXPENSE_SOURCE_MERCHANT_NAME_CODE_POINTS
    ) {
      return fail(["merchantName"]);
    }
  }
  if (
    typeof raw.occurredOn !== "string" ||
    !OCCURRED_ON_PATTERN.test(raw.occurredOn) ||
    !calendarDayIsValid(raw.occurredOn)
  ) {
    return fail(["occurredOn"]);
  }
  const serviceFeeBasisPoints = intIn(raw.serviceFeeBasisPoints, 0, MAX_SERVICE_FEE_BASIS_POINTS, [
    "serviceFeeBasisPoints",
  ]);
  if (!serviceFeeBasisPoints.ok) return serviceFeeBasisPoints;
  const fixedFeeCents = intIn(raw.fixedFeeCents, 0, MAX_TOTAL_CENTS, ["fixedFeeCents"]);
  if (!fixedFeeCents.ok) return fixedFeeCents;

  if (!Array.isArray(raw.items)) return fail(["items"]);
  if (raw.items.length > MAX_ITEMS) return fail(["items"]);
  const items: ContentV1Item[] = [];
  for (let i = 0; i < raw.items.length; i++) {
    const item = decodeContentV1Item(raw.items[i], ["items", i]);
    if (!item.ok) return item;
    items.push(item.value);
  }

  if (raw.itemAssignments !== null && !Array.isArray(raw.itemAssignments)) {
    return fail(["itemAssignments"]);
  }
  let assignments: ContentV1ItemAssignment[] | null = null;
  if (raw.itemAssignments !== null) {
    if (raw.itemAssignments.length > MAX_ITEM_ASSIGNMENTS) return fail(["itemAssignments"]);
    const seenPairs = new Set<string>();
    assignments = [];
    for (let i = 0; i < raw.itemAssignments.length; i++) {
      const row = decodeContentV1Assignment(
        raw.itemAssignments[i],
        ["itemAssignments", i],
        items.length,
        seenPairs,
      );
      if (!row.ok) return row;
      assignments.push(row.value);
    }
  }

  if (
    raw.splitMethod !== null &&
    !(SPLIT_METHODS as readonly string[]).includes(raw.splitMethod as string)
  ) {
    return fail(["splitMethod"]);
  }

  return ok({
    v: 1,
    title: raw.title,
    merchantName: raw.merchantName,
    occurredOn: raw.occurredOn,
    serviceFeeBasisPoints: serviceFeeBasisPoints.value,
    fixedFeeCents: fixedFeeCents.value,
    items,
    itemAssignments: assignments,
    splitMethod: raw.splitMethod as ContentV1["splitMethod"],
  });
}

export function encodeSettlementMoneyV1(money: SettlementMoneyV1): string {
  return JSON.stringify({
    v: money.v,
    amountCents: money.amountCents,
    allowOverpay: money.allowOverpay,
  });
}

function parseSettlementMoneyV1(json: string): ValidationResult<SettlementMoneyV1, FactIssue> {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return fail([]);
  }
  if (!isRecord(raw)) return fail([]);
  const keys = exactKeys(raw, SETTLEMENT_MONEY_KEYS, []);
  if (!keys.ok) return keys;
  if (raw.v !== 1) return fail(["v"]);
  const amountCents = intIn(raw.amountCents, 1, MAX_TOTAL_CENTS, ["amountCents"]);
  if (!amountCents.ok) return amountCents;
  if (typeof raw.allowOverpay !== "boolean") return fail(["allowOverpay"]);
  return ok({ v: 1, amountCents: amountCents.value, allowOverpay: raw.allowOverpay });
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

export function decodeContentV1(json: string): ValidationResult<ContentV1, FactIssue> {
  return canonical(json, parseContentV1, encodeContentV1);
}

export function decodeSettlementMoneyV1(json: string): ValidationResult<SettlementMoneyV1, FactIssue> {
  return canonical(json, parseSettlementMoneyV1, encodeSettlementMoneyV1);
}
