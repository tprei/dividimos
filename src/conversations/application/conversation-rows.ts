import { selectGroupDisplayedArchived, selectMoneyRead } from "@/groups/application/money-read";
import { type ConversationRowData, conversationRow } from "@/conversations/domain/conversation-row";
import type { LedgerReadStatus } from "@/ledger/domain/read-status";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { AppState } from "@/store/app-store";
import { memberOf } from "@/groups/domain/membership";

export function selectUnreadTotal(state: AppState): number {
  const meId = state.me?.id ?? null;
  let total = 0;
  for (const snapshot of Object.values(state.groups)) {
    if (selectGroupDisplayedArchived(state, snapshot)) continue;
    if (meId !== null) {
      const member = memberOf(snapshot.members, meId);
      if (member?.status === "invited") continue;
    }
    total += snapshot.unreadCount;
  }
  return total;
}

interface ConversationRowEntry {
  snapshot: GroupSnapshot;
  moneyReady: boolean;
  row: ConversationRowData | null;
}

export interface ConversationListSections {
  active: ConversationRowData[];
  archived: ConversationRowData[];
  archivedUnreadCount: number;
}

const EMPTY_CONVERSATION_SECTIONS: ConversationListSections = {
  active: [],
  archived: [],
  archivedUnreadCount: 0,
};

interface ConversationSectionsCache {
  meId: string | null;
  groupOrder: string[];
  ledgerRead: Record<string, LedgerReadStatus>;
  entries: Map<string, ConversationRowEntry>;
  sections: ConversationListSections;
}

let conversationSectionsCache: ConversationSectionsCache | null = null;

/**
 * Conversation rows split by the group's archive state, in group order. Rows
 * are cached per group snapshot and money readiness, so a refresh of one
 * conversation rebuilds only that row and a write that touches neither keeps
 * the whole section identities.
 */
export function selectConversationListSections(
  state: AppState,
): ConversationListSections {
  const meId = state.me?.id ?? null;
  if (meId === null) return EMPTY_CONVERSATION_SECTIONS;
  const cache = conversationSectionsCache;
  if (
    cache !== null &&
    cache.meId === meId &&
    cache.ledgerRead === state.ledgerRead &&
    cache.groupOrder.length === state.groupOrder.length &&
    cache.groupOrder.every((groupId, index) => {
      if (groupId !== state.groupOrder[index]) return false;
      const entry = cache.entries.get(groupId);
      return entry !== undefined && entry.snapshot === state.groups[groupId];
    })
  ) {
    return cache.sections;
  }
  const entries = new Map<string, ConversationRowEntry>();
  const active: ConversationRowData[] = [];
  const archived: ConversationRowData[] = [];
  let archivedUnreadCount = 0;
  for (const groupId of state.groupOrder) {
    const snapshot = state.groups[groupId];
    if (snapshot === undefined) continue;
    const reusable =
      cache !== null && cache.meId === meId ? cache.entries.get(groupId) : undefined;
    const moneyReady = selectMoneyRead(state, groupId) === "ready";
    const entry =
      reusable && reusable.snapshot === snapshot && reusable.moneyReady === moneyReady
        ? reusable
        : { snapshot, moneyReady, row: conversationRow(snapshot, meId, moneyReady) };
    entries.set(groupId, entry);
    if (entry.row === null) continue;
    if (selectGroupDisplayedArchived(state, snapshot)) {
      archived.push(entry.row);
      if (entry.row.unreadCount > 0) archivedUnreadCount += 1;
    } else {
      active.push(entry.row);
    }
  }
  const activeStable =
    cache !== null &&
    cache.sections.active.length === active.length &&
    cache.sections.active.every((row, index) => row === active[index]);
  const archivedStable =
    cache !== null &&
    cache.sections.archived.length === archived.length &&
    cache.sections.archived.every((row, index) => row === archived[index]);
  const sections: ConversationListSections = {
    active: activeStable ? cache.sections.active : active,
    archived: archivedStable ? cache.sections.archived : archived,
    archivedUnreadCount,
  };
  conversationSectionsCache = {
    meId,
    groupOrder: state.groupOrder,
    ledgerRead: state.ledgerRead,
    entries,
    sections,
  };
  return conversationSectionsCache.sections;
}
