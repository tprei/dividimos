import { selectOutstandingCents, type DebtRow } from "@/groups/domain/debts";
import type { GroupSnapshot } from "@/groups/domain/group";
import { acceptedMember } from "@/groups/domain/membership";
import type { Participant } from "@/ledger/domain/expense-record";
import type { PaymentRecord } from "@/ledger/domain/settlement-record";

type Direction = DebtRow["direction"];

export interface BillPart {
  userId: string;
  cents: number;
}

export interface BillScope {
  expenseId: string;
  /** What the bill still asks. */
  cents: number;
  /** The payments that already count for the bill between these two people. */
  counted: { id: string; cents: number }[];
  /** The amount of the copied Pix being confirmed, so an answer that came before the dialog opened still shows. */
  copiedCents?: number;
}

export interface BillSide {
  direction: Direction;
  parts: BillPart[] | null;
  /** False when someone on the other side was left out: a guest, or someone not in the group now. */
  everyone: boolean;
}

export type BillPaymentState =
  | {
      kind: "open";
      direction: Direction;
      debts: DebtRow[];
      partPaid: { cents: number; totalCents: number } | null;
    }
  | { kind: "paid"; direction: Direction; cents: number; userId: string | null }
  | { kind: "even" }
  | { kind: "group" };

export interface OwnBill {
  meId: string;
  expenseId: string;
  billedAt: string;
  side: BillSide;
}

export function billSide(
  participants: readonly Participant[],
  meId: string,
  members: GroupSnapshot["members"] | undefined,
): BillSide | null {
  const nets = new Map<string, number>();
  for (const { user, guest, paidCents, shareCents } of participants) {
    const id = user?.id ?? guest?.id;
    if (id !== undefined) nets.set(id, (nets.get(id) ?? 0) + paidCents - shareCents);
  }
  const own = nets.get(meId) ?? 0;
  if (own === 0) return null;
  const direction = own < 0 ? "owes" : "owed";
  const users = new Set(participants.flatMap(({ user }) => (user ? [user.id] : [])));
  const creditors = [...nets].filter(([, net]) => net > 0);
  const facing = [...nets].filter(([, net]) => (own < 0 ? net > 0 : net < 0));
  const others = facing.filter(
    ([userId]) => users.has(userId) && (members === undefined || acceptedMember(members, userId) !== undefined),
  );
  if (others.length === 0) return null;
  const everyone = others.length === facing.length;
  if (creditors.length > 1) return { direction, parts: null, everyone };
  const parts = others.map(([userId, net]) => ({ userId, cents: Math.min(Math.abs(own), Math.abs(net)) }));
  return { direction, parts, everyone };
}

export function openCents(snapshot: GroupSnapshot, fromId: string, toId: string): number {
  return selectOutstandingCents({ groups: { [snapshot.group.id]: snapshot } }, snapshot.group.id, fromId, toId);
}

export function countedForBill(
  payments: readonly PaymentRecord[] | undefined,
  expenseId: string,
  fromId: string,
  toId: string,
): BillScope["counted"] {
  return (payments ?? [])
    .filter((payment) => payment.expenseId === expenseId && payment.fromId === fromId && payment.toUserId === toId)
    .map(({ id, amountCents }) => ({ id, cents: amountCents }));
}

/** What this bill's own payments already cover, and whether an unlinked payment may have paid the rest. */
function paymentsBetween(
  snapshot: GroupSnapshot,
  { expenseId, billedAt }: OwnBill,
  fromId: string,
  toId: string,
  partCents: number,
): { leftCents: number; mayBePaid: boolean } {
  const paidCents = countedForBill(snapshot.payments, expenseId, fromId, toId).reduce(
    (sum, payment) => sum + payment.cents,
    0,
  );
  const leftCents = Math.max(partCents - paidCents, 0);
  const mayBePaid = (snapshot.payments ?? []).some(
    (payment) =>
      payment.fromId === fromId &&
      payment.toUserId === toId &&
      payment.expenseId === null &&
      Date.parse(payment.createdAt) >= Date.parse(billedAt) &&
      (payment.amountCents === partCents || payment.amountCents === leftCents),
  );
  return { leftCents, mayBePaid };
}

export function debtRow(snapshot: GroupSnapshot, { userId, cents }: BillPart, direction: Direction): DebtRow[] {
  const member = acceptedMember(snapshot.members, userId);
  if (!member) return [];
  const { name, handle, avatarUrl } = member.user;
  const isDm = snapshot.group.kind === "dm";
  return [
    {
      groupId: snapshot.group.id,
      groupName: isDm ? name : snapshot.group.name,
      isDm,
      counterpartyKind: "user",
      counterpartyId: userId,
      counterpartyName: name,
      counterpartyHandle: handle,
      counterpartyAvatarUrl: avatarUrl,
      counterpartyDeparted: false,
      amountCents: cents,
      direction,
    },
  ];
}

/** What the bill still asks between the viewer and this person: nothing once an unlinked payment may have paid it. */
export function billLeftCents(snapshot: GroupSnapshot, bill: OwnBill, userId: string): number {
  const {
    meId,
    side: { direction, parts },
  } = bill;
  const part = parts?.find((candidate) => candidate.userId === userId);
  if (!part) return 0;
  const [fromId, toId] = direction === "owes" ? [meId, userId] : [userId, meId];
  const { leftCents, mayBePaid } = paymentsBetween(snapshot, bill, fromId, toId, part.cents);
  return mayBePaid ? 0 : leftCents;
}

export function billPaymentState(snapshot: GroupSnapshot, bill: OwnBill): BillPaymentState {
  const {
    meId,
    side: { direction, parts, everyone },
  } = bill;
  const mine = snapshot.balances.find(({ participantId }) => participantId === meId)?.netCents ?? 0;
  if (parts === null) return { kind: mine === 0 ? "even" : "group" };
  const between = parts.map(({ userId, cents }) => {
    const [fromId, toId] = direction === "owes" ? [meId, userId] : [userId, meId];
    return {
      userId,
      partCents: cents,
      ...paymentsBetween(snapshot, bill, fromId, toId, cents),
      due: openCents(snapshot, fromId, toId),
      reverse: openCents(snapshot, toId, fromId),
    };
  });
  if (everyone && between.every(({ leftCents }) => leftCents === 0)) {
    return {
      kind: "paid",
      direction,
      cents: parts.reduce((sum, { cents }) => sum + cents, 0),
      userId: parts.length === 1 ? parts[0].userId : null,
    };
  }
  const offered = between.filter(({ leftCents, due, mayBePaid }) => leftCents > 0 && due >= leftCents && !mayBePaid);
  const debts = offered
    .flatMap(({ userId, leftCents }) => debtRow(snapshot, { userId, cents: leftCents }, direction))
    .sort((a, b) => b.amountCents - a.amountCents);
  if (debts.length > 0) {
    const [only] = offered;
    const partPaid =
      debts.length === 1 && only.leftCents < only.partCents
        ? { cents: only.partCents - only.leftCents, totalCents: only.partCents }
        : null;
    return { kind: "open", direction, debts, partPaid };
  }
  const settled = mine === 0 && between.every(({ due, reverse }) => due === 0 && reverse === 0);
  return settled ? { kind: "even" } : { kind: "group" };
}
