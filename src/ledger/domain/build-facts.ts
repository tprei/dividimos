import { allocateByWeights } from "@/shared/kernel/allocation";
import { parseDiscountCents } from "@/shared/kernel/discount";
import { fixedFeeParts } from "@/shared/kernel/fixed-fee";
import { computeServiceFeeCents } from "@/shared/kernel/service-fee";
import { type ValidationResult } from "@/shared/kernel/result";
import type { ExpenseHeader, ExpensePayload } from "@/ledger/domain/expense-record";
import { decodeContent, decodeMoneyV1, encodeContent, encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import {
  discountCentsOf,
  type ExpenseContent,
  type FactIssue,
  type MoneyV1,
  type ParticipantV1,
} from "@/ledger/domain/facts";

export type FactBuildInput = {
  header: ExpenseHeader;
  payload: ExpensePayload;
  mintGuestId: () => string;
  assignmentRoomId: string | null;
};

export function buildFactPayloads(
  input: FactBuildInput,
): ValidationResult<{ money: MoneyV1; content: ExpenseContent }, FactIssue> {
  const participants: ParticipantV1[] = input.payload.participants.map((participant) =>
    participant.kind === "user"
      ? { kind: "user", userId: participant.userId }
      : {
          kind: "guest",
          guestId: participant.guestId ?? input.mintGuestId(),
          displayName: participant.displayName.trim(),
        },
  );

  const money: MoneyV1 = {
    v: 1,
    expenseType: input.header.expenseType,
    totalCents: input.header.totalCents,
    participants,
    shares: [...input.payload.shares],
    payers: input.payload.payers.map((payer) => ({
      participantIndex: payer.participantIndex,
      amountCents: payer.amountCents,
    })),
    assignmentRoomId: input.assignmentRoomId,
  };

  const { discountCents } = input.header;
  const fields = {
    title: input.header.title,
    merchantName: input.header.merchantName,
    occurredOn: input.header.occurredOn,
    serviceFeeBasisPoints: input.header.serviceFeeBasisPoints,
    fixedFeeCents: input.header.fixedFeeCents,
    items: input.payload.items.map((item) => ({
      description: item.description,
      quantityMilliunits: item.quantityMilliunits,
      unitPriceCents: item.unitPriceCents,
      totalPriceCents: item.totalPriceCents,
      icon: item.icon ?? null,
    })),
    itemAssignments: input.payload.itemAssignments
      ? input.payload.itemAssignments.map((row) => ({ ...row }))
      : null,
    splitMethod: input.payload.splitMethod ?? null,
  };
  const content: ExpenseContent = discountCents === 0 ? { v: 1, ...fields } : { v: 2, ...fields, discountCents };

  const moneyCheck = decodeMoneyV1(encodeMoneyV1(money));
  if (!moneyCheck.ok) return moneyCheck;
  const contentCheck = decodeContent(encodeContent(content));
  if (!contentCheck.ok) return contentCheck;
  return { ok: true, value: { money: moneyCheck.value, content: contentCheck.value } };
}

function lineTotalCents(quantityMilliunits: number, unitPriceCents: number): number {
  return Number((BigInt(quantityMilliunits) * BigInt(unitPriceCents) + BigInt(500)) / BigInt(1000));
}

/**
 * Display consistency between the decoded content and the authoritative
 * money part: itemized lines plus fees minus the discount must rebuild the
 * money total, and the per-participant reconciliation (service fee and
 * discount by consumption weights, fixed fee evenly among who was charged it)
 * must land exactly on the money shares. A
 * `false` here only flags "detalhes inconsistentes"; validity and balances
 * never depend on content.
 */
export function checkContentAgainstMoney(content: ExpenseContent, money: MoneyV1): boolean {
  if (money.expenseType === "single_amount") {
    return (
      content.items.length === 0 &&
      content.serviceFeeBasisPoints === 0 &&
      content.fixedFeeCents === 0 &&
      discountCentsOf(content) === 0 &&
      content.itemAssignments === null
    );
  }
  if (content.items.length === 0) return false;

  let subtotalCents = 0;
  for (const item of content.items) {
    if (lineTotalCents(item.quantityMilliunits, item.unitPriceCents) !== item.totalPriceCents) {
      return false;
    }
    subtotalCents += item.totalPriceCents;
  }
  const serviceFee = computeServiceFeeCents(subtotalCents, content.serviceFeeBasisPoints);
  if (!serviceFee.ok) return false;
  const discount = parseDiscountCents(discountCentsOf(content), subtotalCents);
  if (!discount.ok) return false;
  if (subtotalCents + serviceFee.value + content.fixedFeeCents - discount.value !== money.totalCents) {
    return false;
  }
  if (content.itemAssignments === null) return true;

  const participantCount = money.participants.length;
  const perParticipant = new Array<number>(participantCount).fill(0);
  const perItem = new Array<number>(content.items.length).fill(0);
  const withItem = new Set<number>();
  const seenPairs = new Set<string>();
  for (const row of content.itemAssignments) {
    if (
      !Number.isSafeInteger(row.itemIndex) ||
      row.itemIndex < 0 ||
      row.itemIndex >= content.items.length
    ) {
      return false;
    }
    if (
      !Number.isSafeInteger(row.participantIndex) ||
      row.participantIndex < 0 ||
      row.participantIndex >= participantCount
    ) {
      return false;
    }
    if (!Number.isSafeInteger(row.amountCents) || row.amountCents < 0) return false;
    const pairKey = `${row.itemIndex}:${row.participantIndex}`;
    if (seenPairs.has(pairKey)) return false;
    seenPairs.add(pairKey);
    perItem[row.itemIndex] += row.amountCents;
    perParticipant[row.participantIndex] += row.amountCents;
    withItem.add(row.participantIndex);
  }
  for (let i = 0; i < content.items.length; i++) {
    if (perItem[i] !== content.items[i].totalPriceCents) return false;
  }

  let feeShares: readonly number[];
  if (serviceFee.value === 0) {
    feeShares = new Array<number>(participantCount).fill(0);
  } else {
    const allocatedFee = allocateByWeights(serviceFee.value, perParticipant);
    if (!allocatedFee.ok) return false;
    feeShares = allocatedFee.value;
  }
  const discountShares = allocateByWeights(discount.value, perParticipant);
  if (!discountShares.ok) return false;
  const allocatedFixed = fixedFeeParts(
    content.fixedFeeCents,
    money.shares.map((shareCents, index) => ({ hasItem: withItem.has(index), shareCents })),
  );
  if (!allocatedFixed.ok) return false;
  const fixedShares = allocatedFixed.value;
  for (let p = 0; p < participantCount; p++) {
    const shareCents = perParticipant[p] + feeShares[p] + fixedShares[p] - discountShares.value[p];
    if (shareCents !== money.shares[p]) return false;
  }
  return true;
}
