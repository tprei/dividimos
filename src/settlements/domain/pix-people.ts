import type { DebtRow } from "@/groups/domain/debts";
import type { GroupSnapshot } from "@/groups/domain/group";
import { isAcceptedMember, otherAcceptedMembers } from "@/groups/domain/membership";
import type { Person } from "@/people/domain/person";
import type { PaymentMode } from "./payment-pair";

type Pair = Pick<DebtRow, "groupId" | "counterpartyId">;

export const samePair = (a: Pair, b: Pair) => a.groupId === b.groupId && a.counterpartyId === b.counterpartyId;

/** A Pix can be registered with someone still in the group, and with a guest only when the guest is who paid. */
function settledByPix(mode: PaymentMode, debt: DebtRow): boolean {
  if (debt.counterpartyDeparted || debt.counterpartyFormerGuest) return false;
  return mode === "pay" ? debt.direction === "owes" && debt.counterpartyKind === "user" : debt.direction === "owed";
}

/** The debts a Pix that was already sent or received can settle. Who the viewer just copied a Pix from comes first. */
export function debtsForPix(mode: PaymentMode, debts: readonly DebtRow[], copied: DebtRow | undefined): DebtRow[] {
  const open = debts.filter((debt) => settledByPix(mode, debt));
  if (mode !== "pay" || copied === undefined) return open;
  return [copied, ...open.filter((debt) => !samePair(debt, copied))];
}

export interface PixCircle {
  id: string;
  title: string;
  people: { groupId: string; person: Person }[];
}

interface OthersForPix {
  /** Groups and conversations whose balances are known, in the order they are shown. */
  groups: readonly GroupSnapshot[];
  meId: string;
  blockedIds: ReadonlySet<string>;
  /** Already offered with their debt. */
  listed: readonly Pair[];
}

const CONVERSATIONS = "conversations";

/** Everyone else a Pix can be registered with, one list per group and one for the conversations. */
export function othersForPix({ groups, meId, blockedIds, listed }: OthersForPix): PixCircle[] {
  const circles: PixCircle[] = [];
  const conversations: PixCircle = { id: CONVERSATIONS, title: "Conversas", people: [] };
  for (const { group, dmState, members } of groups) {
    if (!isAcceptedMember(members, meId) || dmState === "declined") continue;
    const people = otherAcceptedMembers(members, meId)
      .map(({ user }) => ({ groupId: group.id, person: user }))
      .filter(
        ({ groupId, person }) =>
          !person.isBot &&
          !blockedIds.has(person.id) &&
          !listed.some((pair) => samePair(pair, { groupId, counterpartyId: person.id })),
      )
      .sort((a, b) => a.person.name.localeCompare(b.person.name, "pt-BR"));
    if (people.length === 0) continue;
    if (group.kind === "dm") conversations.people.push(...people);
    else circles.push({ id: group.id, title: group.name, people });
  }
  return conversations.people.length === 0 ? circles : [...circles, conversations];
}
