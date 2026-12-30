import type { ExpenseItemAssignmentPayload } from "@/ledger/domain/expense-record";
import type { MoneyV1, ParticipantV1 } from "@/ledger/domain/facts";

export interface MoneyByAccount {
  money: MoneyV1;
  /** Where each recorded place ended up, for the rows that point at one by its number. */
  placeOf: readonly number[];
}

/**
 * What a version divided, with whoever claimed a guest listed by account, as if they had never been one.
 * An older or deleted version may list the same person both ways, and there their two places become one.
 */
export function moneyByAccount(guestClaims: ReadonlyMap<string, string>, recorded: MoneyV1): MoneyByAccount {
  const participants: ParticipantV1[] = [];
  const shares: number[] = [];
  const places = new Map<string, number>();
  const placeOf = recorded.participants.map((participant, index) => {
    const claimerId = participant.kind === "guest" ? guestClaims.get(participant.guestId) : undefined;
    const person: ParticipantV1 = claimerId === undefined ? participant : { kind: "user", userId: claimerId };
    const id = person.kind === "user" ? person.userId : person.guestId;
    const place = places.get(id) ?? participants.push(person) - 1;
    places.set(id, place);
    shares[place] = (shares[place] ?? 0) + recorded.shares[index];
    return place;
  });
  const payers = recorded.payers.map((payer) => ({ ...payer, participantIndex: placeOf[payer.participantIndex] }));
  return { money: { ...recorded, participants, shares, payers }, placeOf };
}

/** Who had each item, once `moneyByAccount` moved people around. */
export function assignmentsByAccount(
  recorded: readonly ExpenseItemAssignmentPayload[],
  placeOf: readonly number[],
): ExpenseItemAssignmentPayload[] {
  const rows = new Map<string, ExpenseItemAssignmentPayload>();
  for (const { itemIndex, participantIndex, amountCents } of recorded) {
    const place = placeOf[participantIndex] ?? participantIndex;
    const key = `${itemIndex}:${place}`;
    rows.set(key, { itemIndex, participantIndex: place, amountCents: (rows.get(key)?.amountCents ?? 0) + amountCents });
  }
  return [...rows.values()];
}
