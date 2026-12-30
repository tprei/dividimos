import { centsText } from "@/expenses/domain/item-division";
import type {
  ReceiptAdjustment,
  ReceiptAdjustmentKind,
  ReceiptItem,
  ScannedReceipt,
} from "@/expenses/domain/receipt";
import { receiptCharges, serviceRateLine } from "@/expenses/domain/receipt-charges";
import { combineReceiptLines } from "@/expenses/domain/receipt-lines";
import { parseServiceFeeInput } from "@/expenses/domain/service-fee-input";
import { MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS } from "@/ledger/domain/expense-limits";
import { MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { parseExpenseCentsText } from "@/shared/kernel/decimal-text";
import { parseDiscountCents } from "@/shared/kernel/discount";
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

/** A fee or a discount while the person checks what the scan read. The percentage of the service is typed apart. */
export type ReviewAdjustment = {
  id: number;
  label: string;
  kind: ReceiptAdjustmentKind;
  amountText: string;
};

export function reviewAdjustments({ adjustments }: Pick<ScannedReceipt, "adjustments">): ReviewAdjustment[] {
  const rate = serviceRateLine(adjustments);
  return adjustments
    .filter((line) => line !== rate)
    .map(({ label, kind, amountCents }, id) => ({ id, label, kind, amountText: centsText(amountCents) }));
}

export function newAdjustment(
  current: readonly ReviewAdjustment[],
  kind: "discount" | "other_fee",
  amountCents: number,
): ReviewAdjustment {
  return {
    id: Math.max(-1, ...current.map(({ id }) => id)) + 1,
    label: "",
    kind,
    amountText: amountCents > 0 ? centsText(amountCents) : "",
  };
}

/** `25,` is somebody about to type the cents, so it already counts as 25,00. */
function adjustmentCents({ amountText }: ReviewAdjustment): number | null {
  return amountCentsForText(amountText.replace(/[.,]$/, ""));
}

export function isAdjustmentValid(adjustment: ReviewAdjustment): boolean {
  return adjustmentCents(adjustment) !== null;
}

/** Any percentage printed on these lines stops counting once the amount is what the person checks. */
function checkedAdjustment(adjustment: ReviewAdjustment): ReceiptAdjustment {
  const { label, kind } = adjustment;
  return { label, kind, amountCents: adjustmentCents(adjustment) ?? 0, percentBasisPoints: 0 };
}

/** A service fee printed only in reais already has its own line, so a percentage beside it would read as a second one. */
export function asksServiceRate({ adjustments }: Pick<ScannedReceipt, "adjustments">): boolean {
  return serviceRateLine(adjustments) !== undefined || adjustments.every(({ kind }) => kind !== "service_fee");
}

export function correctedAdjustments(
  { adjustments }: Pick<ScannedReceipt, "adjustments">,
  checked: readonly ReviewAdjustment[],
  { serviceFeeBasisPoints, serviceFeeCents }: Pick<ReviewTotals, "serviceFeeBasisPoints" | "serviceFeeCents">,
): ReceiptAdjustment[] {
  const lines = checked.map(checkedAdjustment);
  if (!serviceFeeBasisPoints) return lines;
  const label = serviceRateLine(adjustments)?.label ?? "Taxa de serviço";
  return [
    { label, kind: "service_fee", amountCents: serviceFeeCents, percentBasisPoints: serviceFeeBasisPoints },
    ...lines,
  ];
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

export type TotalsProblem = "above_cap" | "discount_above_items" | "nothing_left";

export type ReviewTotals = {
  subtotalCents: number;
  /** Null while the typed percentage cannot be read. */
  serviceFeeBasisPoints: number | null;
  serviceFeeCents: number;
  totalCents: number;
  problem: TotalsProblem | null;
  /** Everything about the receipt can be recorded as it is. */
  valid: boolean;
};

function totalsProblem(subtotalCents: number, discountCents: number, totalCents: number): TotalsProblem | null {
  if (Math.max(subtotalCents, totalCents) > (MAX_EXPENSE_CENTS as number)) return "above_cap";
  if (subtotalCents === 0) return null;
  if (!parseDiscountCents(discountCents, subtotalCents).ok) return "discount_above_items";
  return totalCents === 0 ? "nothing_left" : null;
}

export function reviewTotals(
  rows: readonly ReviewRow[],
  adjustments: readonly ReviewAdjustment[],
  { serviceFee, occurredOn }: { serviceFee: string; occurredOn: string },
): ReviewTotals {
  const subtotalCents = rows.reduce((sum, row) => sum + row.item.totalCents, 0);
  const rate = parseServiceFeeInput(serviceFee);
  const fee = rate.ok ? computeServiceFeeCents(subtotalCents, rate.value) : null;
  const serviceFeeCents = fee?.ok ? fee.value : 0;
  const { fixedFeesCents, discountCents } = receiptCharges(adjustments.map(checkedAdjustment));
  const totalCents = Math.max(0, subtotalCents + serviceFeeCents + fixedFeesCents - discountCents);
  const problem = totalsProblem(subtotalCents, discountCents, totalCents);
  return {
    subtotalCents,
    serviceFeeBasisPoints: rate.ok ? rate.value : null,
    serviceFeeCents,
    totalCents,
    problem,
    valid:
      rows.length > 0 &&
      rows.every(isRowValid) &&
      adjustments.every(isAdjustmentValid) &&
      problem === null &&
      isDateValid(occurredOn) &&
      fee?.ok === true,
  };
}

/** What the printed total has that nothing on the screen explains. */
export type ReceiptDifference = {
  /** Positive when the receipt charges more than what was read. */
  cents: number;
  /** Where to look first. It only orders the suggestions, because the person says what the difference is. */
  lookFirst: "items" | "adjustments";
};

export function receiptDifference(
  { printedSubtotalCents, totalCents }: Pick<ScannedReceipt, "printedSubtotalCents" | "totalCents">,
  review: Pick<ReviewTotals, "subtotalCents" | "totalCents">,
): ReceiptDifference | null {
  const cents = totalCents - review.totalCents;
  if (totalCents === 0 || cents === 0) return null;
  if (printedSubtotalCents === 0) return { cents, lookFirst: cents > 0 ? "items" : "adjustments" };
  return { cents, lookFirst: printedSubtotalCents === review.subtotalCents ? "adjustments" : "items" };
}
