import { guestOf, type GroupPerson } from "@/groups/domain/event-names";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { ExpensePayload } from "@/ledger/domain/expense-record";
import { bumpNet } from "@/ledger/domain/nets";
import { transfersFromBalances } from "@/ledger/domain/transfers";
import type { GuestRefund } from "@/settlements/domain/guest-refund";
import { personOf } from "@/settlements/domain/settlement-people";

/** What somebody will owe once a bill is saved or deleted. */
export interface DebtAfter {
  from: GroupPerson;
  to: GroupPerson;
  amountCents: number;
}

/** What each participant has to receive, or owes when negative. */
export type Nets = Map<string, number>;

export function netsOf(snapshot: GroupSnapshot): Nets {
  return new Map(snapshot.balances.map(({ participantId, netCents }) => [participantId, netCents]));
}

/** The viewer gives back every refund whole, whoever received the money. */
export function moveRefunds(nets: Nets, refunds: readonly GuestRefund[], viewerId: string): void {
  for (const { guestId, refundCents } of refunds) {
    bumpNet(nets, guestId, -refundCents);
    bumpNet(nets, viewerId, refundCents);
  }
}

function transfersOf(snapshot: GroupSnapshot, nets: Nets) {
  return transfersFromBalances(
    Array.from(nets, ([participantId, netCents]) => ({
      kind: guestOf(snapshot, participantId) ? "guest" : "user",
      participantId,
      netCents,
    })),
  );
}

/** Every debt after the change, marked when it goes to the viewer and is new or larger than before. */
function comparedDebts(snapshot: GroupSnapshot, before: Nets, after: Nets, viewerId: string) {
  const owedBefore = new Map(
    transfersOf(snapshot, before)
      .filter(({ toId }) => toId === viewerId)
      .map(({ fromId, amountCents }) => [fromId, amountCents]),
  );
  return transfersOf(snapshot, after).map((transfer) => ({
    ...transfer,
    moreForViewer: transfer.toId === viewerId && transfer.amountCents > (owedBefore.get(transfer.fromId) ?? 0),
  }));
}

function debtOf(
  snapshot: GroupSnapshot,
  { fromId, toId, amountCents }: { fromId: string; toId: string; amountCents: number },
): DebtAfter {
  return { from: personOf(snapshot, fromId), to: personOf(snapshot, toId), amountCents };
}

/** After a deletion: all that whoever ends worse off will owe, and every debt to the viewer that is new or larger. */
export function debtsAfterDeletion(snapshot: GroupSnapshot, before: Nets, after: Nets, viewerId: string): DebtAfter[] {
  return comparedDebts(snapshot, before, after, viewerId)
    .filter(({ fromId, moreForViewer }) => moreForViewer || (after.get(fromId) ?? 0) < (before.get(fromId) ?? 0))
    .map((transfer) => debtOf(snapshot, transfer));
}

export interface SavedBillParts {
  expenseId: string;
  payload: Pick<ExpensePayload, "participants" | "shares" | "payers">;
}

/**
 * The group with the guests this edit adds, who can be named before the bill is saved, and the id of everybody on the
 * bill in its order.
 */
export function withBillGuests(
  snapshot: GroupSnapshot,
  { expenseId, payload }: SavedBillParts,
): { group: GroupSnapshot; ids: string[] } {
  const added: GroupSnapshot["guests"] = [];
  const ids = payload.participants.map((participant, index) => {
    if (participant.kind === "user") return participant.userId;
    if (participant.guestId !== null) return participant.guestId;
    const id = `new-guest-${index}`;
    added.push({ id, displayName: participant.displayName, expenseId, billCount: 1 });
    return id;
  });
  return { group: { ...snapshot, guests: [...snapshot.guests, ...added] }, ids };
}

/** Everybody who will owe the viewer more than they do now, once the bill is saved with its refunds. */
export function debtsToViewerAfter(
  snapshot: GroupSnapshot,
  viewerId: string,
  bill: SavedBillParts,
  refunds: readonly GuestRefund[],
): DebtAfter[] {
  const { expenseId, payload } = bill;
  const { group, ids } = withBillGuests(snapshot, bill);
  const before = netsOf(snapshot);
  const after: Nets = new Map(before);
  for (const { participantId, netCents } of snapshot.expenseBalances?.[expenseId] ?? []) {
    bumpNet(after, participantId, -netCents);
  }
  ids.forEach((id, index) => bumpNet(after, id, -payload.shares[index]));
  for (const { participantIndex, amountCents } of payload.payers) bumpNet(after, ids[participantIndex], amountCents);
  moveRefunds(after, refunds, viewerId);
  return comparedDebts(group, before, after, viewerId)
    .filter(({ moreForViewer }) => moreForViewer)
    .map((transfer) => debtOf(group, transfer));
}
