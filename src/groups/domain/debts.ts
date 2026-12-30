import { userNetCents } from "@/ledger/domain/group-balances";
import { transfersFromBalances } from "@/ledger/domain/transfers";
import type { GroupSnapshot, MemberStatus } from "@/groups/domain/group";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { ParticipantKind } from "@/ledger/domain/balances";

export interface DebtRow {
  groupId: string;
  groupName: string;
  isDm: boolean;
  counterpartyKind: ParticipantKind;
  counterpartyId: string;
  counterpartyName: string;
  counterpartyHandle: string | null;
  counterpartyAvatarUrl: string | null;
  counterpartyDeparted: boolean;
  counterpartyFormerGuest?: true;
  amountCents: number;
  direction: "owes" | "owed";
}

interface Counterparty {
  kind: ParticipantKind;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
  status: MemberStatus | null;
  departed: boolean;
  formerGuest?: true;
}

function resolveCounterparty(snapshot: GroupSnapshot, participantId: string): Counterparty | null {
  for (const member of snapshot.members) {
    if (member.userId === participantId) {
      return {
        kind: "user",
        name: member.user.name,
        handle: member.user.handle,
        avatarUrl: member.user.avatarUrl,
        status: member.status,
        departed: false,
      };
    }
  }
  for (const guest of snapshot.guests) {
    if (guest.id === participantId) {
      return { kind: "guest", name: guest.displayName, handle: null, avatarUrl: null, status: null, departed: false };
    }
  }
  for (const former of snapshot.formerMembers) {
    if (former.id === participantId) {
      return {
        kind: "user",
        name: former.name,
        handle: former.handle,
        avatarUrl: former.avatarUrl,
        status: null,
        departed: true,
      };
    }
  }
  for (const former of snapshot.formerGuests) {
    if (former.id === participantId) {
      return {
        kind: "guest",
        name: former.displayName,
        handle: null,
        avatarUrl: null,
        status: null,
        departed: false,
        formerGuest: true,
      };
    }
  }
  return null;
}

export function debtRowsForGroup(snapshot: GroupSnapshot, meId: string): DebtRow[] {
  const rows: DebtRow[] = [];
  for (const transfer of transfersFromBalances(snapshot.balances)) {
    const direction = transfer.fromId === meId ? "owes" : transfer.toId === meId ? "owed" : null;
    if (!direction) continue;

    const counterpartyId = direction === "owes" ? transfer.toId : transfer.fromId;
    const counterparty = resolveCounterparty(snapshot, counterpartyId);
    if (!counterparty || counterparty.status === "invited") continue;

    const isDm = snapshot.group.kind === "dm";
    rows.push({
      groupId: snapshot.group.id,
      groupName: isDm ? counterparty.name : snapshot.group.name,
      isDm,
      counterpartyKind: counterparty.kind,
      counterpartyId,
      counterpartyName: counterparty.name,
      counterpartyHandle: counterparty.handle,
      counterpartyAvatarUrl: counterparty.avatarUrl,
      counterpartyDeparted: counterparty.departed,
      ...(counterparty.formerGuest && { counterpartyFormerGuest: true }),
      amountCents: transfer.amountCents,
      direction,
    });
  }
  return rows;
}

/** The parts of the store that decide who owes whom. */
interface DebtSources {
  me: { id: string } | null;
  groupOrder: readonly string[];
  groups: Record<string, GroupSnapshot>;
  ledgerRead: Record<string, LedgerReadStatus>;
}

interface DebtRowsCache {
  groups: Record<string, GroupSnapshot>;
  ledgerRead: Record<string, LedgerReadStatus>;
  meId: string | null;
  rows: DebtRow[];
}

let debtRowsCache: DebtRowsCache | null = null;

export function selectDebtRows(state: DebtSources): DebtRow[] {
  const meId = state.me?.id ?? null;
  if (
    debtRowsCache &&
    debtRowsCache.groups === state.groups &&
    debtRowsCache.ledgerRead === state.ledgerRead &&
    debtRowsCache.meId === meId
  ) {
    return debtRowsCache.rows;
  }
  const rows: DebtRow[] = [];
  if (meId !== null) {
    for (const groupId of state.groupOrder) {
      const snapshot = state.groups[groupId];
      // selectMoneyRead's predicate, which this module can't import: app-selectors reaches it through lib/conversations.
      if (!snapshot || state.ledgerRead[groupId]?.kind !== "ready") continue;
      rows.push(...debtRowsForGroup(snapshot, meId));
    }
  }
  debtRowsCache = { groups: state.groups, ledgerRead: state.ledgerRead, meId, rows };
  return rows;
}

export function personDebtRows(rows: readonly DebtRow[], userId: string): { netCents: number; rows: DebtRow[] } {
  const matched = rows.filter((row) => row.counterpartyKind === "user" && row.counterpartyId === userId);
  return { netCents: netDebtCents(matched), rows: matched };
}

/** Positive when the viewer is owed. */
export function netDebtCents(rows: readonly DebtRow[]): number {
  return rows.reduce((sum, row) => sum + (row.direction === "owed" ? row.amountCents : -row.amountCents), 0);
}

/** The balances frozen with people who left, one per person and direction. */
export function frozenDebts(rows: readonly DebtRow[]): DebtRow[] {
  const merged = new Map<string, DebtRow>();
  for (const row of rows) {
    if (!row.counterpartyDeparted) continue;
    const key = `${row.counterpartyId}:${row.direction}`;
    const held = merged.get(key);
    merged.set(key, held === undefined ? row : { ...held, amountCents: held.amountCents + row.amountCents });
  }
  return [...merged.values()];
}

/**
 * Amount `fromId` may still pay `toId` in `groupId`. The cap is the two nets,
 * as `settlement_overpay` in `src/ledger/domain/fact-rules.ts` derives it, not
 * the minimized pair edge: a reroute can dissolve the greedy edge while both
 * nets still face each other. Only user balances count, so a guest caps at 0.
 */
export function selectOutstandingCents(
  state: Pick<DebtSources, "groups">,
  groupId: string,
  fromId: string,
  toId: string,
): number {
  const snapshot = state.groups[groupId];
  if (!snapshot) return 0;
  const fromNet = userNetCents(snapshot.balances, fromId);
  const toNet = userNetCents(snapshot.balances, toId);
  if (fromNet >= 0 || toNet <= 0) return 0;
  return Math.min(-fromNet, toNet);
}
