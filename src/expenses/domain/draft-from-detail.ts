import { percentagesOfParts } from "@/expenses/domain/edit-bill-split";
import { equalItemSplits } from "@/expenses/domain/edit-items";
import {
  DEFAULT_GROUP_CHOICE,
  newDraftId,
  personIdsOf,
  type DraftChange,
  type DraftItem,
  type DraftItemSplit,
  type DraftPayer,
  type DraftSplit,
  type Guest,
} from "@/expenses/domain/expense-draft";
import { contentsToRecord } from "@/expenses/domain/unsaved-work";
import type { GroupMember } from "@/groups/domain/group";
import type { DivisionMethod, ExpenseDetail } from "@/ledger/domain/expense-record";
import type { Person } from "@/people/domain/person";
import { memberOf } from "@/groups/domain/membership";

function recordedSplits(
  consumers: readonly { userId: string; shareCents: number }[],
  method: DivisionMethod,
): DraftSplit[] {
  const percentages = method === "percentage" ? percentagesOfParts(consumers.map(({ shareCents }) => shareCents)) : null;
  return consumers.map(({ userId, shareCents }, index) => {
    let value = shareCents;
    if (method === "equal") value = 100 / consumers.length;
    else if (percentages) value = percentages[index] / 100;
    return { userId, splitType: method, value, computedAmountCents: shareCents };
  });
}

/** The draft that edits a recorded expense. `members` fill in profiles the detail does not carry. */
export function draftFromDetail(detail: ExpenseDetail, members: readonly GroupMember[]): DraftChange {
  const record = detail.expense;
  const current = detail.current;
  const payload = current.payload;

  const localIdByIndex = new Map<number, string>();
  const participants: Person[] = [];
  const guests: Guest[] = [];
  for (const participant of detail.participants) {
    const ref = payload.participants[participant.participantIndex];
    if (participant.kind === "user") {
      const userId = ref?.kind === "user" ? ref.userId : "";
      const profile =
        participant.user ?? memberOf(members, userId)?.user ?? null;
      participants.push(profile ?? { id: userId, handle: "", name: "Alguém", avatarUrl: null, isBot: false });
      localIdByIndex.set(participant.participantIndex, profile?.id ?? userId);
    } else {
      const guestId =
        participant.guest?.id ?? (ref?.kind === "guest" ? ref.guestId : null);
      const displayName =
        participant.guest?.displayName ?? (ref?.kind === "guest" ? ref.displayName : "Convidado");
      if (!guestId) continue;
      guests.push({ id: guestId, name: displayName, remoteId: guestId });
      localIdByIndex.set(participant.participantIndex, guestId);
    }
  }

  const items: DraftItem[] = payload.items.map((item) => ({
    id: newDraftId(),
    expenseId: record.id,
    description: item.description,
    quantity: item.quantityMilliunits,
    unitPriceCents: item.unitPriceCents,
    totalPriceCents: item.totalPriceCents,
    icon: item.icon,
    createdAt: current.createdAt,
  }));

  const payers: DraftPayer[] = payload.payers.flatMap((payer) => {
    const userId = localIdByIndex.get(payer.participantIndex);
    return userId ? [{ expenseId: record.id, userId, amountCents: payer.amountCents }] : [];
  });

  // Reopens the control the author used. Versions written before the method
  // was recorded fall back to fixed amounts, which is what they effectively
  // were: only the cents survived.
  const authoredMethod: DivisionMethod = payload.splitMethod ?? "fixed";
  const method = current.expenseType === "single_amount" ? authoredMethod : "fixed";
  const billSplits = recordedSplits(
    detail.participants.flatMap(({ participantIndex, shareCents }) => {
      const userId = localIdByIndex.get(participantIndex);
      return userId && shareCents > 0 ? [{ userId, shareCents }] : [];
    }),
    method,
  );

  let splits: DraftItemSplit[] = [];
  if (current.expenseType === "itemized") {
    const personIds = personIdsOf({ participants, guests });
    if (payload.itemAssignments) {
      splits = payload.itemAssignments.flatMap((row) => {
        const item = items[row.itemIndex];
        const userId = localIdByIndex.get(row.participantIndex);
        if (!item || !userId) return [];
        return [{
          id: newDraftId(),
          itemId: item.id,
          userId,
          splitType: "fixed" as const,
          value: row.amountCents,
          computedAmountCents: row.amountCents,
        }];
      });
    } else if (personIds.length > 0) {
      splits = items.flatMap((item) => equalItemSplits(item, personIds));
    }
  }

  const draft = {
    expense: {
      id: record.id,
      groupId: record.groupId,
      creatorId: record.creatorId,
      title: current.title,
      merchantName: current.merchantName ?? undefined,
      expenseType: current.expenseType,
      totalAmount: current.totalCents,
      serviceFeePercent: current.serviceFeeBasisPoints / 100,
      serviceFeeBasisPoints: current.serviceFeeBasisPoints,
      fixedFees: current.fixedFeeCents,
      createdAt: record.createdAt,
      updatedAt: current.createdAt,
      recordedUserIds: participants.map((person) => person.id),
      recordedVersionNo: record.lastRecordedVersionNo,
    },
    totalAmountInput: current.expenseType === "single_amount" ? current.totalCents : 0,
    participants,
    guests,
    items,
    payers,
    splits,
    billSplits,
    occurredOn: record.occurredOn,
    receiptAccessKey: null,
    ...DEFAULT_GROUP_CHOICE,
  };
  return { ...draft, expense: { ...draft.expense, recordedContents: contentsToRecord(draft) } };
}
