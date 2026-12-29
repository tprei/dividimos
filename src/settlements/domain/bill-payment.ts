import { selectOutstandingCents, type DebtRow } from "@/groups/domain/debts";
import type { GroupSnapshot } from "@/groups/domain/group";
import { RECENT_SETTLEMENTS } from "@/groups/domain/group-view";
import { acceptedMember } from "@/groups/domain/membership";
import type { Participant } from "@/ledger/domain/expense-record";

type Direction = DebtRow["direction"];

export interface BillPart {
  userId: string;
  cents: number;
}

export interface BillScope {
  expenseId: string;
  cents: number;
}

export interface BillSide {
  direction: Direction;
  parts: BillPart[] | null;
}

export type BillPaymentState =
  | { kind: "open"; direction: Direction; debts: DebtRow[] }
  | { kind: "even" }
  | { kind: "group" };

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
  const others = [...nets].filter(([userId, net]) => {
    const facesMe = own < 0 ? net > 0 : net < 0;
    return facesMe && users.has(userId) && (members === undefined || acceptedMember(members, userId) !== undefined);
  });
  if (others.length === 0) return null;
  if (creditors.length > 1) return { direction, parts: null };
  const parts = others.map(([userId, net]) => ({ userId, cents: Math.min(Math.abs(own), Math.abs(net)) }));
  return { direction, parts };
}

function openCents(snapshot: GroupSnapshot, fromId: string, toId: string): number {
  return selectOutstandingCents({ groups: { [snapshot.group.id]: snapshot } }, snapshot.group.id, fromId, toId);
}

function mayHavePaid(snapshot: GroupSnapshot, billedAt: string, fromId: string, toId: string, cents: number): boolean {
  const since = snapshot.settlements.filter(({ createdAt }) => Date.parse(createdAt) >= Date.parse(billedAt));
  if (since.length === RECENT_SETTLEMENTS) return true;
  return since.some(
    (payment) => payment.fromId === fromId && payment.toUserId === toId && payment.amountCents === cents,
  );
}

function debtRow(snapshot: GroupSnapshot, { userId, cents }: BillPart, direction: Direction): DebtRow[] {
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

export function billPaymentState(
  snapshot: GroupSnapshot,
  meId: string,
  billedAt: string,
  { direction, parts }: BillSide,
): BillPaymentState {
  const mine = snapshot.balances.find(({ participantId }) => participantId === meId)?.netCents ?? 0;
  if (parts === null) return { kind: mine === 0 ? "even" : "group" };
  const between = parts.map((part) => {
    const [fromId, toId] = direction === "owes" ? [meId, part.userId] : [part.userId, meId];
    return {
      part,
      due: openCents(snapshot, fromId, toId),
      reverse: openCents(snapshot, toId, fromId),
      repeats: mayHavePaid(snapshot, billedAt, fromId, toId, part.cents),
    };
  });
  const debts = between
    .filter(({ part, due, repeats }) => due >= part.cents && !repeats)
    .flatMap(({ part }) => debtRow(snapshot, part, direction))
    .sort((a, b) => b.amountCents - a.amountCents);
  if (debts.length > 0) return { kind: "open", direction, debts };
  const settled = mine === 0 && between.every(({ due, reverse }) => due === 0 && reverse === 0);
  return settled ? { kind: "even" } : { kind: "group" };
}
