import type { GroupPerson } from "@/groups/domain/event-names";
import type { GroupSnapshot } from "@/groups/domain/group";
import { departedMembersOf, isAcceptedMember } from "@/groups/domain/membership";
import { bumpNet } from "@/ledger/domain/nets";
import { isRefundBill } from "@/ledger/domain/refund-bill";
import { debtsAfterDeletion, moveRefunds, netsOf, type DebtAfter, type Nets } from "@/settlements/domain/debts-after";
import { guestRefunds, type GuestRefund } from "@/settlements/domain/guest-refund";
import { personOf } from "@/settlements/domain/settlement-people";
import { isSettlementParty } from "@/settlements/domain/settlement-policy";

export interface RecordedPayment {
  id: string;
  expenseId: string;
  payer: GroupPerson;
  receiver: GroupPerson;
  amountCents: number;
  createdAt: string;
  canUndo: boolean;
  /** `undoing` while an undo sent from this device has no answer yet. An undone payment is no longer in the group's. */
  state: "counted" | "undoing" | "undone";
}

/** Why the bill cannot be deleted, whatever is undone first. */
export type DeletionBlock =
  | { kind: "room" }
  | { kind: "outsider" }
  | { kind: "departed"; person: GroupPerson }
  /** The bill records money given back to this guest, who would be owed it again. */
  | { kind: "refund"; guest: GroupPerson };

export interface BillDeletion {
  block: DeletionBlock | null;
  payments: RecordedPayment[];
  /** Guests who paid more than they owe without this bill, and get the difference back from the viewer. */
  refunds: GuestRefund[];
  /**
   * What whoever the deletion leaves worse off will owe, and every debt to the viewer that is new or larger, once every
   * payment is undone or corrected.
   */
  debtsAfter: DebtAfter[];
}

function recordedPayments(snapshot: GroupSnapshot, expenseId: string, viewerId: string): RecordedPayment[] {
  const found: RecordedPayment[] = [];
  const lists = [
    ["counted", snapshot.payments],
    ["undoing", snapshot.undoingPayments],
  ] as const;
  for (const [state, payments = []] of lists) {
    for (const { id, expenseId: billId, fromId, toUserId, amountCents, createdAt } of payments) {
      if (billId !== expenseId) continue;
      found.push({
        id,
        expenseId,
        payer: personOf(snapshot, fromId),
        receiver: personOf(snapshot, toUserId),
        amountCents,
        createdAt,
        // Only a member's payment records its bill, so the payer is never a guest.
        canUndo: isSettlementParty(viewerId, { kind: "user", id: fromId }, toUserId),
        state,
      });
    }
  }
  return found;
}

function netsWithoutPayments(snapshot: GroupSnapshot, expenseId: string): Nets {
  const nets = netsOf(snapshot);
  for (const payment of snapshot.payments ?? []) {
    if (payment.expenseId !== expenseId) continue;
    bumpNet(nets, payment.fromId, -payment.amountCents);
    bumpNet(nets, payment.toUserId, payment.amountCents);
  }
  return nets;
}

/** The balance of someone who left is frozen, so neither an undo nor the deletion may leave it open. */
function departedInTheWay(
  snapshot: GroupSnapshot,
  payments: readonly RecordedPayment[],
  billPeople: readonly string[],
  after: Nets,
): GroupPerson | undefined {
  const leftOpen = billPeople.filter((id) => after.has(id));
  const touched = [...payments.flatMap(({ payer, receiver }) => [payer.id, receiver.id]), ...leftOpen];
  const id = touched.find(
    (personId) =>
      !isAcceptedMember(snapshot.members, personId) &&
      departedMembersOf(snapshot).some((person) => person.id === personId),
  );
  return id === undefined ? undefined : personOf(snapshot, id);
}

/** What deleting the bill takes and leaves behind. Null while the group's payments are not known. */
export function billDeletion(
  snapshot: GroupSnapshot | undefined,
  expenseId: string,
  viewerId: string,
): BillDeletion | null {
  if (snapshot?.payments === undefined) return null;
  const payments = recordedPayments(snapshot, expenseId, viewerId);
  const billBalances = snapshot.expenseBalances?.[expenseId] ?? [];
  const before = netsWithoutPayments(snapshot, expenseId);
  const after: Nets = new Map(before);
  for (const { participantId, netCents } of billBalances) bumpNet(after, participantId, -netCents);
  const refunds = guestRefunds(snapshot, viewerId, { expenseId, shares: new Map() });
  moveRefunds(after, refunds, viewerId);

  let block: DeletionBlock | null = null;
  const refusal = snapshot.editRefusals?.[expenseId];
  const owedAgain = isRefundBill(expenseId)
    ? refunds.find(({ beyondReceivedCents }) => beyondReceivedCents > 0)
    : undefined;
  const departed = departedInTheWay(
    snapshot,
    payments,
    billBalances.map(({ participantId }) => participantId),
    after,
  );
  if (refusal !== undefined) block = { kind: refusal === "assignment_room_editor" ? "room" : "outsider" };
  else if (departed !== undefined) block = { kind: "departed", person: departed };
  else if (owedAgain !== undefined) block = { kind: "refund", guest: personOf(snapshot, owedAgain.guestId) };

  return { block, payments, refunds, debtsAfter: debtsAfterDeletion(snapshot, before, after, viewerId) };
}
