import { hasSeveralUnits, type ClaimMode } from "@/expenses/domain/claim-mode";
import { centsText } from "@/expenses/domain/item-division";
import type { ReceiptItem, ScannedReceipt } from "@/expenses/domain/receipt";
import { combineReceiptLines } from "@/expenses/domain/receipt-lines";
import { parseServiceFeeInput } from "@/expenses/domain/service-fee-input";
import { MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS } from "@/ledger/domain/expense-limits";
import { MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { parseExpenseCentsText } from "@/shared/kernel/decimal-text";
import {
  MAX_EXPENSE_QUANTITY_MILLIUNITS,
  parseExpenseQuantity,
  unitPriceCentsForLineTotal,
} from "@/shared/kernel/quantity";
import {
  computeServiceFeeCents,
  formatServiceFeeBasisPoints,
  parseServiceFeeBasisPoints,
} from "@/shared/kernel/service-fee";

/** One line of the receipt while the person checks what the scan read. */
export type ReviewRow = {
  /** Position on the printed receipt. */
  origin: number;
  item: ReceiptItem;
  amountText: string;
  /** The printed lines behind a combined row. Empty for a line of its own. */
  members: readonly ReviewRow[];
};

export function reviewRows(receipt: ScannedReceipt): ReviewRow[] {
  return receipt.items.map((item, origin) => {
    const quantity = parseExpenseQuantity(item.quantity);
    return {
      origin,
      item: { ...item, quantity: quantity.ok ? (quantity.value as number) : 1000 },
      amountText: centsText(item.totalCents),
      members: [],
    };
  });
}

export function blankRow(origin: number): ReviewRow {
  return {
    origin,
    item: { description: "", quantity: 1000, unitPriceCents: 0, totalCents: 0 },
    amountText: "",
    members: [],
  };
}

export function isBlankRow({ amountText, item }: ReviewRow): boolean {
  return item.description.trim() === "" && amountText.trim() === "";
}

export function nextOrigin(rows: readonly ReviewRow[], receipt: ScannedReceipt): number {
  const taken = rows.flatMap((row) => [row.origin, ...row.members.map((member) => member.origin)]);
  return Math.max(receipt.items.length - 1, ...taken) + 1;
}

export function combinedRow(rows: readonly ReviewRow[]): ReviewRow {
  const item = combineReceiptLines(rows.map((row) => row.item));
  return {
    origin: rows[0].origin,
    item,
    amountText: centsText(item.totalCents),
    members: rows
      .flatMap((row) => (row.members.length > 0 ? row.members : [row]))
      .sort((left, right) => left.origin - right.origin),
  };
}

function amountCentsForText(text: string): number | null {
  const parsed = parseExpenseCentsText(text, { format: "plain_decimal", zeroPolicy: "positive" });
  return parsed.ok ? (parsed.value as number) : null;
}

export function withName(row: ReviewRow, description: string): ReviewRow {
  return { ...row, item: { ...row.item, description } };
}

export function withSplitMode(row: ReviewRow, splitMode: ClaimMode): ReviewRow {
  return { ...row, item: { ...row.item, splitMode } };
}

/** The printed lines behind a combined row, each claimed the way the combined row was. */
export function separatedRows({ item, members }: ReviewRow): ReviewRow[] {
  return members.map((member) => ({ ...member, item: { ...member.item, splitMode: item.splitMode } }));
}

/** Keeps what was typed even while it is not an amount the quantity can divide. */
export function withAmount(row: ReviewRow, amountText: string): ReviewRow {
  const totalCents = amountCentsForText(amountText);
  const unitPriceCents = totalCents === null ? null : unitPriceCentsForLineTotal(row.item.quantity, totalCents);
  if (totalCents === null || unitPriceCents === null) return { ...row, amountText };
  return { ...row, amountText, item: { ...row.item, totalCents, unitPriceCents } };
}

export function withQuantity(row: ReviewRow, quantity: number): ReviewRow {
  if (quantity <= 0 || quantity > MAX_EXPENSE_QUANTITY_MILLIUNITS) return row;
  const totalCents = amountCentsForText(row.amountText) ?? row.item.totalCents;
  const unitPriceCents = unitPriceCentsForLineTotal(quantity, totalCents);
  if (unitPriceCents === null) return { ...row, item: { ...row.item, quantity } };
  return { ...row, item: { ...row.item, quantity, unitPriceCents, totalCents } };
}

export type AmountProblem = "missing" | "uneven";

export function amountProblem({ amountText, item }: ReviewRow): AmountProblem | null {
  const amount = amountCentsForText(amountText);
  if (amount === null) return "missing";
  return unitPriceCentsForLineTotal(item.quantity, amount) === null ? "uneven" : null;
}

export function isNameValid({ item }: ReviewRow): boolean {
  const name = item.description.trim();
  return name.length > 0 && Array.from(name).length <= MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS;
}

export function isRowValid(row: ReviewRow): boolean {
  return isNameValid(row) && amountProblem(row) === null;
}

export function isDateValid(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().startsWith(value);
}

export function serviceFeeInput(basisPoints: number): string {
  const parsed = parseServiceFeeBasisPoints(basisPoints);
  return parsed.ok ? formatServiceFeeBasisPoints(parsed.value).replace("%", "") : "0";
}

export type ReviewTotals = {
  subtotalCents: number;
  /** Null while the typed percentage cannot be read. */
  serviceFeeBasisPoints: number | null;
  serviceFeeCents: number;
  totalCents: number;
  withinCap: boolean;
  /** Everything about the receipt can be recorded as it is. */
  valid: boolean;
};

export function reviewTotals(
  rows: readonly ReviewRow[],
  { serviceFee, fixedFeesCents, occurredOn }: { serviceFee: string; fixedFeesCents: number; occurredOn: string },
): ReviewTotals {
  const subtotalCents = rows.reduce((sum, row) => sum + row.item.totalCents, 0);
  const rate = parseServiceFeeInput(serviceFee);
  const fee = rate.ok ? computeServiceFeeCents(subtotalCents, rate.value) : null;
  const serviceFeeCents = fee?.ok ? fee.value : 0;
  const totalCents = subtotalCents + serviceFeeCents + fixedFeesCents;
  const withinCap = totalCents <= (MAX_EXPENSE_CENTS as number);
  return {
    subtotalCents,
    serviceFeeBasisPoints: rate.ok ? rate.value : null,
    serviceFeeCents,
    totalCents,
    withinCap,
    valid:
      rows.length > 0 &&
      rows.every(isRowValid) &&
      withinCap &&
      isDateValid(occurredOn) &&
      fee?.ok === true,
  };
}

export function roomModes(rows: readonly ReviewRow[]): ClaimMode[] {
  return rows.map(({ item }) => (hasSeveralUnits(item.quantity) ? (item.splitMode ?? "per_unit") : "shared"));
}
