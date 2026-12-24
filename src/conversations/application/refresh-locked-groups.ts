import { lockedChat } from "@/groups/domain/locked-message";
import { reconcileChat } from "@/lib/sync/chat-reconcile";
import { drainGroups, refreshLedgerProjection } from "@/lib/sync/encrypted-ledger-refresh";
import { requestKeyringSync } from "@/lib/sync/keyring";
import { acceptedGroupIds } from "@/groups/application/accepted-groups";
import { getAuthGeneration } from "@/shared/backend/session";
import { useAppStore } from "@/stores/app-store";

async function drainLedgerReads(
  filter: (groupId: string) => boolean,
  refresh: (groupId: string) => Promise<unknown>,
): Promise<void> {
  const auth = getAuthGeneration();
  await requestKeyringSync();
  const viewerId = useAppStore.getState().me?.id;
  if (viewerId === undefined || getAuthGeneration() !== auth) return;
  await drainGroups(acceptedGroupIds(viewerId).filter(filter), async (groupId) => {
    if (getAuthGeneration() !== auth) return;
    // Each failure is already published as that group's read status.
    await refresh(groupId).catch(() => undefined);
  });
}

export function lockedReadsOf(groupId: string): { projection: boolean; conversation: boolean } {
  const { ledgerRead, groups, conversations } = useAppStore.getState();
  const read = ledgerRead[groupId];
  return {
    projection: read?.kind !== "ready" || read.pending === true || lockedChat(groups[groupId]?.lastMessage),
    conversation: conversations[groupId]?.messages.some(lockedChat) ?? false,
  };
}

export function refreshLockedLedgers(): Promise<void> {
  return drainLedgerReads((groupId) => {
    const locked = lockedReadsOf(groupId);
    return locked.projection || locked.conversation;
  }, async (groupId) => {
    const locked = lockedReadsOf(groupId);
    if (locked.conversation) reconcileChat(groupId);
    if (locked.projection) await refreshLedgerProjection(groupId);
  });
}
