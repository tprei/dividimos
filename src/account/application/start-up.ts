import { LedgerError, isAbandonedRequest } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { sameGroupMetadata } from "@/groups/domain/group-snapshot";
import type { UserProfile } from "@/people/domain/person";
import { getAuthGeneration } from "@/shared/backend/session";
import { refreshHostedAssignmentRooms, refreshMyOpenAssignmentRooms } from "@/rooms/application/load-rooms";
import { readUserBlocks } from "@/people/infrastructure/block-rpc";
import { loadConversation } from "@/conversations/application/load-conversation";
import { fenceDroppedGroupReads } from "@/groups/application/load-group";
import { openLedgerBootstrap } from "@/groups/application/open-group-metadata";
import { portfolioRequestMark, syncVisibleLedgers } from "@/conversations/application/load-all-groups";
import { readSealedBootstrap } from "@/groups/infrastructure/group-rpc";

let blockListEpoch = 0;

export function advanceBlockListEpoch(): void {
  blockListEpoch += 1;
}

export function currentBlockListEpoch(): number {
  return blockListEpoch;
}

let bootstrapInFlight: { generation: number; promise: Promise<void> } | null = null;
let bootstrapPending: { generation: number; promise: Promise<void> } | null = null;

export function loadedConversationIds(): string[] {
  return Object.entries(useAppStore.getState().conversations)
    .filter(([, conversation]) => conversation.messages.length > 0)
    .map(([id]) => id);
}

export function reloadClearedConversations(ids: string[], generation: number): void {
  if (getAuthGeneration() !== generation) return;
  const { conversations } = useAppStore.getState();
  for (const id of ids) {
    if (conversations[id]?.messages.length === 0) void loadConversation(id).catch(() => undefined);
  }
}

async function executeBootstrap(generation: number): Promise<void> {
  const store = useAppStore.getState();
  // The membership set as it stood when the request left: the response cannot
  // speak for groups created or removed after this point.
  const knownGroupIds = Object.keys(store.groups);
  const epoch = blockListEpoch;
  store.setBootstrapLoading();
  void refreshHostedAssignmentRooms();
  // Tracked and coalesced with the realtime handler's refresh; the store
  // action makes apply order against applyLedgerBootstrap irrelevant.
  void refreshMyOpenAssignmentRooms();

  let data;
  let blockedUsers: UserProfile[] | null;
  // A portfolio read whose request leaves after this one is reused only when the bootstrap changes no metadata by value,
  // so a portfolio request that reaches the server first can only miss a change the bootstrap also did not show.
  const requestMark = portfolioRequestMark();
  try {
    const [wire, blocks] = await Promise.all([
      readSealedBootstrap(),
      readUserBlocks().catch(() => null),
    ]);
    blockedUsers = blocks;
    data = await openLedgerBootstrap(wire);
  } catch (error) {
    // A failed read must not clear projections; it records why and rethrows so
    // the caller can retry.
    if (getAuthGeneration() !== generation) return;
    if (isAbandonedRequest(error)) {
      if (document.visibilityState === "visible") void catchUpBootstrap().catch(() => undefined);
      return;
    }
    useAppStore
      .getState()
      .setBootstrapError(error instanceof LedgerError ? error.code : "unknown");
    throw error;
  }

  // The account may have been replaced, signed out, or the root torn down
  // while this request was in flight; publishing then would resurrect data
  // belonging to a previous session.
  if (getAuthGeneration() !== generation) return;
  const state = useAppStore.getState();
  const loadedIds = loadedConversationIds();
  if (blockedUsers !== null && blockListEpoch === epoch) state.applyUserBlocks(blockedUsers);
  state.applyLedgerBootstrap(data, knownGroupIds);
  reloadClearedConversations(loadedIds, generation);
  const kept = useAppStore.getState().groups;
  fenceDroppedGroupReads(Object.keys(state.groups).filter((id) => kept[id] === undefined), state);
  const metadataChanged = Object.keys(kept).length !== Object.keys(state.groups).length
    || Object.entries(kept).some(([id, group]) => !sameGroupMetadata(state.groups[id], group));
  void syncVisibleLedgers(metadataChanged ? null : requestMark).catch(() => undefined);
}

export function runBootstrap(): Promise<void> {
  const generation = getAuthGeneration();
  if (bootstrapInFlight === null || bootstrapInFlight.generation !== generation) {
    const entry: { generation: number; promise: Promise<void> } = {
      generation,
      promise: executeBootstrap(generation).finally(() => {
        // Clear only this request's entry: a newer generation's request must
        // survive an older one settling late.
        if (bootstrapInFlight === entry) bootstrapInFlight = null;
      }),
    };
    bootstrapInFlight = entry;
  }
  return bootstrapInFlight.promise;
}

export function catchUpBootstrap(): Promise<void> {
  const generation = getAuthGeneration();
  const current = bootstrapInFlight;
  if (current === null || current.generation !== generation) return runBootstrap();

  const pending = bootstrapPending;
  if (pending !== null && pending.generation === generation) return pending.promise;

  const entry: { generation: number; promise: Promise<void> } = {
    generation,
    promise: current.promise
      .catch(() => undefined)
      .then(() => {
        // Free the slot the moment this follow-up's read starts, not when it
        // settles: a call made during the read must queue behind it, not share
        // a read that already left.
        if (bootstrapPending === entry) bootstrapPending = null;
        if (getAuthGeneration() !== generation) return;
        return runBootstrap();
      }),
  };
  bootstrapPending = entry;
  return entry.promise;
}

async function bootstrapIfStale(maxAgeMs = 60_000): Promise<void> {
  const { bootstrapStatus, lastBootstrapAt } = useAppStore.getState();
  const abandoned = bootstrapStatus === "loading" && bootstrapInFlight === null;
  if (!abandoned && lastBootstrapAt !== null) {
    const elapsed = Date.now() - Date.parse(lastBootstrapAt);
    if (!Number.isNaN(elapsed) && elapsed < maxAgeMs) {
      return;
    }
  }
  await runBootstrap();
}

export function attachVisibilityRefresh(onError: (error: unknown) => void): () => void {
  if (typeof document === "undefined") {
    return () => {};
  }

  const handleVisibilityChange = () => {
    if (document.visibilityState !== "visible") return;
    bootstrapIfStale().catch(onError);
  };

  document.addEventListener("visibilitychange", handleVisibilityChange);
  return () => {
    document.removeEventListener("visibilitychange", handleVisibilityChange);
  };
}
