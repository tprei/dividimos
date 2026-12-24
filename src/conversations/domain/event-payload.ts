import type { GroupEvent } from "@/conversations/domain/message";
import type { ParticipantKind } from "@/ledger/domain/balances";

export interface EventPayment {
  payer: { kind: ParticipantKind; id: string };
  toUserId: string;
  amountCents: number;
}

/** The payment an event records. Null until this device can read it. */
export function paymentOf(event: GroupEvent): EventPayment | null {
  const { fromKind, fromId, toUserId, amountCents } = event.payload;
  if (fromKind !== "user" && fromKind !== "guest") return null;
  if (typeof fromId !== "string" || typeof toUserId !== "string" || typeof amountCents !== "number") return null;
  return { payer: { kind: fromKind, id: fromId }, toUserId, amountCents };
}

const DONE_BY_THE_SUBJECT = ["member_joined", "member_left", "guest_claimed"];

/** Who an event is about: the people invited, reminded or removed, or the one who came or went. */
export function subjectIdsOf(event: GroupEvent): string[] {
  const { userIds } = event.payload;
  if (event.kind === "member_invited" && Array.isArray(userIds)) {
    return userIds.filter((id): id is string => typeof id === "string");
  }
  const subject = event.subjectUserId ?? (DONE_BY_THE_SUBJECT.includes(event.kind) ? event.actorId : null);
  return subject === null ? [] : [subject];
}
