import type {
  ExpenseItemAssignmentPayload,
  ExpenseItemPayload,
  ExpensePayerPayload,
  Participant,
} from "@/ledger/domain/expense-record";
import { computeServiceFeeCents } from "@/shared/kernel/service-fee";

/** Basis points (0–10_000) of `part` within `whole`; 0 when `whole` is not positive. */
export function shareBasisPoints(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.round((part * 10_000) / whole);
}

export type OwnPart = Pick<Participant, "shareCents" | "paidCents">;

export function ownPart(participants: readonly Participant[], userId: string | undefined): OwnPart | undefined {
  const own = participants.filter(({ user }) => user !== null && user.id === userId);
  if (own.length === 0) return undefined;
  return {
    shareCents: own.reduce((sum, { shareCents }) => sum + shareCents, 0),
    paidCents: own.reduce((sum, { paidCents }) => sum + paidCents, 0),
  };
}

export interface ItemConsumer {
  participantIndex: number;
  amountCents: number;
  basisPoints: number;
}

export interface ItemAttribution {
  consumers: ItemConsumer[];
  assignedCents: number;
  /** Item total minus what the assignments cover. 0 when fully divided. */
  unassignedCents: number;
}

/** Groups the persisted assignments for one item, biggest consumer first. */
export function attributeItem(
  itemIndex: number,
  itemTotalCents: number,
  assignments: ExpenseItemAssignmentPayload[] | null,
): ItemAttribution {
  const consumers: ItemConsumer[] = [];
  let assignedCents = 0;
  for (const assignment of assignments ?? []) {
    if (assignment.itemIndex !== itemIndex) continue;
    consumers.push({
      participantIndex: assignment.participantIndex,
      amountCents: assignment.amountCents,
      basisPoints: shareBasisPoints(assignment.amountCents, itemTotalCents),
    });
    assignedCents += assignment.amountCents;
  }
  consumers.sort(
    (a, b) => b.amountCents - a.amountCents || a.participantIndex - b.participantIndex,
  );
  return { consumers, assignedCents, unassignedCents: itemTotalCents - assignedCents };
}

/** What the service fee came to over the bill's items, or null when the rate can't apply to them. */
export function attributeServiceFee(
  items: ExpenseItemPayload[],
  serviceFeeBasisPoints: number,
): number | null {
  const subtotalCents = items.reduce((sum, item) => sum + item.totalPriceCents, 0);
  const fee = computeServiceFeeCents(subtotalCents, serviceFeeBasisPoints);
  return fee.ok ? fee.value : null;
}

export interface PayerAttribution {
  participantIndex: number;
  amountCents: number;
  basisPoints: number;
}

/** Payers with a nonzero contribution, biggest first. */
export function attributePayers(
  payers: ExpensePayerPayload[],
  totalCents: number,
): PayerAttribution[] {
  return payers
    .filter((payer) => payer.amountCents > 0)
    .map((payer) => ({
      participantIndex: payer.participantIndex,
      amountCents: payer.amountCents,
      basisPoints: shareBasisPoints(payer.amountCents, totalCents),
    }))
    .sort((a, b) => b.amountCents - a.amountCents || a.participantIndex - b.participantIndex);
}
