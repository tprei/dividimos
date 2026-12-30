import type {
  GroupSnapshot,
  GroupLedgerMetadata,
  Group,
  GroupAvatar,
  LedgerBootstrap,
} from "@/groups/domain/group";
import type { ChatLastMessage } from "./message";
import type { GroupSpending } from "@/ledger/domain/spending";
import { equalBytes } from "@/shared/kernel/bytes";
import { departedMembersOf } from "./membership";

export type GroupMoney = Pick<
  GroupSnapshot,
  "balances" | "guests" | "formerGuests" | "settlements" | "voidedSettlementIds" | "payments" | "undoingPayments" |
  "expenseVersions" | "expenseBalances" | "editRefusals" | "recentExpenses" | "expenseCount" | "pairwiseEdges"
> & { spending: GroupSpending | null };

export const EMPTY_GROUP_MONEY: GroupMoney = {
  balances: [],
  guests: [],
  formerGuests: [],
  settlements: [],
  recentExpenses: [],
  expenseCount: 0,
  pairwiseEdges: [],
  spending: null,
};

/**
 * Group metadata whose sealed profile is open: `group.name` and `overview.avatar`
 * are the in-memory identity the store merges.
 */
export type OpenedGroupMetadata = Omit<GroupLedgerMetadata, "group" | "profile"> & {
  group: Group;
  overview: { avatar: GroupAvatar };
};

export type OpenedLedgerBootstrap = Omit<LedgerBootstrap, "groups"> & { groups: OpenedGroupMetadata[] };

/**
 * Joins structural metadata with a money projection. A former member stays
 * listed only while they carry a net, and an archived group reads as active
 * while the viewer carries one, as the server decided from its balances.
 * `departedMembers` keeps everyone who left, so the history can name them.
 */
export function groupSnapshotOf(input: {
  meta: OpenedGroupMetadata;
  money: GroupMoney;
  viewerId: string | null;
  moneyConfirmed: boolean;
}): GroupSnapshot {
  const { meta, money, viewerId, moneyConfirmed } = input;
  const withNet = new Set(money.balances.flatMap((row) => (row.kind === "user" ? [row.participantId] : [])));
  return {
    group: meta.group,
    dmCounterparty: meta.dmCounterparty,
    dmState: meta.dmState,
    members: meta.members,
    balances: money.balances,
    guests: money.guests,
    formerGuests: money.formerGuests,
    settlements: money.settlements,
    voidedSettlementIds: money.voidedSettlementIds,
    payments: money.payments,
    undoingPayments: money.undoingPayments,
    expenseVersions: money.expenseVersions,
    expenseBalances: money.expenseBalances,
    editRefusals: money.editRefusals,
    recentExpenses: money.recentExpenses,
    lastEventId: meta.lastEventId,
    unreadCount: meta.unreadCount,
    lastMessage: meta.lastMessage,
    lastActivityAt: meta.lastActivityAt,
    expenseCount: money.expenseCount,
    pairwiseEdges: money.pairwiseEdges,
    archivedAt: viewerId !== null && withNet.has(viewerId) ? null : meta.archivedAt,
    financialHistorySharedAt: meta.financialHistorySharedAt,
    formerMembers: moneyConfirmed
      ? meta.formerMembers.filter((profile) => withNet.has(profile.id))
      : meta.formerMembers,
    departedMembers: meta.formerMembers,
    overview: { avatar: meta.overview.avatar, spending: money.spending },
  };
}

export function moneylessSnapshot(snapshot: GroupSnapshot): GroupSnapshot {
  return {
    ...snapshot,
    balances: [],
    guests: [],
    formerGuests: [],
    settlements: [],
    payments: [],
    undoingPayments: [],
    expenseVersions: {},
    expenseBalances: {},
    editRefusals: {},
    recentExpenses: [],
    expenseCount: 0,
    pairwiseEdges: [],
    overview: snapshot.overview === undefined
      ? undefined
      : { avatar: snapshot.overview.avatar, spending: null },
  };
}

export const UNOPENED_GROUP_NAME = "Grupo";

/** Durable rows never hold the opened name or photo; bootstrap reopens the sealed profile. */
export function withoutOpenedIdentity(snapshot: GroupSnapshot): GroupSnapshot {
  return {
    ...snapshot,
    group: { ...snapshot.group, name: UNOPENED_GROUP_NAME },
    overview: snapshot.overview === undefined
      ? undefined
      : { ...snapshot.overview, avatar: { kind: "initials" } },
  };
}

export function metadataOfSnapshot(snapshot: GroupSnapshot): OpenedGroupMetadata {
  return {
    group: snapshot.group,
    dmCounterparty: snapshot.dmCounterparty,
    dmState: snapshot.dmState,
    members: snapshot.members,
    lastEventId: snapshot.lastEventId,
    unreadCount: snapshot.unreadCount,
    lastMessage: snapshot.lastMessage,
    lastActivityAt: snapshot.lastActivityAt,
    archivedAt: snapshot.archivedAt,
    financialHistorySharedAt: snapshot.financialHistorySharedAt,
    formerMembers: departedMembersOf(snapshot),
    overview: { avatar: snapshot.overview?.avatar ?? { kind: "initials" } },
  };
}

export function sameMetadataValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left instanceof Uint8Array || right instanceof Uint8Array) {
    return left instanceof Uint8Array && right instanceof Uint8Array && equalBytes(left, right);
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length
      && left.every((value, index) => sameMetadataValue(value, right[index]));
  }
  if (!(left instanceof Object) || !(right instanceof Object)) return false;
  for (const key in left) {
    if (Object.hasOwn(left, key) && (!Object.hasOwn(right, key) || !sameMetadataValue(Reflect.get(left, key), Reflect.get(right, key)))) {
      return false;
    }
  }
  for (const key in right) {
    if (Object.hasOwn(right, key) && !Object.hasOwn(left, key)) return false;
  }
  return true;
}

export function sameGroupMetadata(left: GroupSnapshot | undefined, right: GroupSnapshot | undefined): boolean {
  if (left === right) return true;
  return left !== undefined && right !== undefined
    && sameMetadataValue(metadataOfSnapshot(left), metadataOfSnapshot(right));
}

/**
 * The metadata to publish when an answer arrives for a group that was `asked` about. An archive patched in since then
 * stays, and so does a message newer than the answer's. Metadata replaced since then stays whole, and `null` means it
 * already belongs to a later ledger.
 */
export function metadataFromAnswer(
  answered: OpenedGroupMetadata,
  asked: GroupSnapshot,
  shown: GroupSnapshot | undefined,
): OpenedGroupMetadata | null {
  if (sameGroupMetadata(shown, asked)) return answered;
  if (shown === undefined || answered.group.ledgerVersion < shown.group.ledgerVersion) return null;
  if (shown.group !== asked.group) return metadataOfSnapshot(shown);
  const newerMessage = shown.lastMessage !== null && !sameMetadataValue(shown.lastMessage, asked.lastMessage)
    && (answered.lastMessage === null || shown.lastMessage.createdAt > answered.lastMessage.createdAt);
  return {
    ...answered,
    archivedAt: shown.archivedAt === asked.archivedAt ? answered.archivedAt : shown.archivedAt,
    unreadCount: newerMessage && shown.unreadCount !== asked.unreadCount ? shown.unreadCount : answered.unreadCount,
    lastMessage: newerMessage ? shown.lastMessage : answered.lastMessage,
  };
}

export function computeGroupOrder(groups: Record<string, GroupSnapshot>): string[] {
  return Object.keys(groups).sort((a, b) => {
    const at = groups[a]?.lastActivityAt ?? "";
    const bt = groups[b]?.lastActivityAt ?? "";
    if (at === bt) return a < b ? -1 : a > b ? 1 : 0;
    return at > bt ? -1 : 1;
  });
}

export function mergeChatPreview(
  held: ChatLastMessage | null | undefined,
  incoming: ChatLastMessage | null,
): ChatLastMessage | null {
  if (
    held === null || held === undefined || incoming === null
    || held.senderId !== incoming.senderId || held.createdAt !== incoming.createdAt
  ) return incoming;
  if (held.erased) return held;
  return !incoming.erased && incoming.content === null && held.content !== null ? held : incoming;
}
