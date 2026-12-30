import type { ChangeSummary } from "@/ledger/domain/expense-record";
import type { MoneyV1, ParticipantV1 } from "./facts";

function participantIdOf(participant: ParticipantV1): string {
  return participant.kind === "user" ? participant.userId : participant.guestId;
}

function payerMultiset(money: MoneyV1): string[] {
  return money.payers
    .map((payer) => {
      const participant = money.participants[payer.participantIndex];
      const id = participant === undefined ? "" : participantIdOf(participant);
      return `${id}:${payer.amountCents}`;
    })
    .sort();
}

/**
 * Client-side change summary: order-preserving participant
 * diff over `userId`/`guestId`, title and total shown only as pairs when they
 * actually changed, and payers compared as multisets of (participantId,
 * amountCents) so a pure reorder is not a change. A guest who left the bill
 * counts as the account that claimed them, so an account taking its guest's
 * place adds and removes nobody.
 */
export function buildChangeSummary(
  prev: { money: MoneyV1; title: string },
  next: { money: MoneyV1; title: string },
  guestClaims: ReadonlyMap<string, string> = new Map(),
): ChangeSummary {
  const nextIds = next.money.participants.map(participantIdOf);
  const prevIds = prev.money.participants
    .map(participantIdOf)
    .map((id) => (nextIds.includes(id) ? id : (guestClaims.get(id) ?? id)));

  const beforePayers = payerMultiset(prev.money);
  const afterPayers = payerMultiset(next.money);
  const payersChanged =
    beforePayers.length !== afterPayers.length ||
    beforePayers.some((entry, index) => entry !== afterPayers[index]);

  return {
    title: prev.title === next.title ? null : [prev.title, next.title],
    totalCents:
      prev.money.totalCents === next.money.totalCents
        ? null
        : [prev.money.totalCents, next.money.totalCents],
    participantsAdded: nextIds.filter((id) => !prevIds.includes(id)),
    participantsRemoved: prevIds.filter((id) => !nextIds.includes(id)),
    payersChanged,
  };
}
