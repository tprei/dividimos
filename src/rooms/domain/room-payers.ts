import type { ExpensePayerPayload } from "@/ledger/domain/expense-record";
import type { RoomParticipant, RoomSnapshot, RoomView } from "@/rooms/domain/room";
import { allocateEvenly } from "@/shared/kernel/allocation";

type HostView = Extract<RoomView, { role: "host" }>;

/** What one person paid, before the room becomes an expense. */
export interface RoomPayerDraft {
  userId: string;
  amountCents: number;
}

export interface EligiblePayer {
  userId: string;
  participant: RoomParticipant;
  /** Position in the expense, counted over everyone still in the room. */
  participantIndex: number;
}

export function activeParticipants(room: Pick<RoomSnapshot, "participants">): RoomParticipant[] {
  return room.participants
    .filter((participant) => !participant.removed)
    .sort((left, right) => left.ordinal - right.ordinal);
}

/** Only people with an account can be the ones who paid. */
export function eligiblePayers(view: HostView): EligiblePayer[] {
  const refByParticipantId = new Map(view.participantRefs.map((entry) => [entry.participantId, entry.ref]));
  return activeParticipants(view.room).flatMap((participant, participantIndex) => {
    const ref = refByParticipantId.get(participant.id);
    return !participant.isGuest && ref?.kind === "user" && ref.userId.length > 0
      ? [{ userId: ref.userId, participant, participantIndex }]
      : [];
  });
}

/** Drops amounts of people who left the room. Returns the same array when nothing changes. */
export function keepEligiblePayers(view: HostView, payers: RoomPayerDraft[]): RoomPayerDraft[] {
  const eligibleIds = new Set(eligiblePayers(view).map(({ userId }) => userId));
  const kept = payers.filter(
    ({ userId, amountCents }) => eligibleIds.has(userId) && Number.isSafeInteger(amountCents) && amountCents > 0,
  );
  return kept.length === payers.length ? payers : kept;
}

export function splitPaymentEqually(totalCents: number, userIds: string[]): RoomPayerDraft[] | null {
  const amounts = userIds.length === 0 ? null : allocateEvenly(totalCents, userIds.length);
  return amounts?.ok ? userIds.map((userId, index) => ({ userId, amountCents: amounts.value[index] })) : null;
}

export function payerPayload(view: HostView, payers: readonly RoomPayerDraft[]): ExpensePayerPayload[] {
  const indexByUserId = new Map(eligiblePayers(view).map((payer) => [payer.userId, payer.participantIndex]));
  return payers.flatMap(({ userId, amountCents }) => {
    const participantIndex = indexByUserId.get(userId);
    return participantIndex === undefined ? [] : [{ participantIndex, amountCents }];
  });
}

export function buildRoomFailureMessage(code: string): string {
  if (code === "incomplete_expense") return "Ainda há itens com quantidade sem dono.";
  if (code === "allocation_exceeds_total") {
    return "Uma escolha ficou acima da quantidade do item. Atualize a sala.";
  }
  return "A divisão mudou ou está incompleta. Atualize a sala antes de registrar.";
}
