import { RequestError, isAbandonedRequest } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { groupReadKey } from "@/store/read-keys";
import { readInFlight } from "@/store/read-status";
import { sameGroupMetadata } from "@/groups/domain/group-snapshot";
import type { Person } from "@/people/domain/person";
import { loadHostedRooms, loadMyOpenRooms } from "@/rooms/application/load-rooms";
import { readUserBlocks } from "@/people/infrastructure/block-rpc";
import { loadConversation } from "@/conversations/application/load-conversation";
import { dropGroupInvitedAgain, fenceDroppedGroupReads, readGroup } from "@/groups/application/read-group";
import { openLedgerBootstrap } from "@/groups/application/open-group-metadata";
import { allGroupsRequestMark, loadVisibleGroups, startEarlyReads } from "@/conversations/application/load-all-groups";
import type { SealedLedgerBootstrap } from "@/groups/infrastructure/group-metadata-wire";
import { readSealedBootstrap } from "@/groups/infrastructure/group-rpc";
import { currentSession, type Session } from "@/shared/backend/session";

let blockListEpoch = 0;

export function advanceBlockListEpoch(): void {
  blockListEpoch += 1;
}

export function currentBlockListEpoch(): number {
  return blockListEpoch;
}

let bootstrapInFlight: { session: Session; promise: Promise<void> } | null = null;
let bootstrapPending: { session: Session; promise: Promise<void> } | null = null;

export function loadedConversationIds(): string[] {
  return Object.entries(useAppStore.getState().conversations)
    .filter(([, conversation]) => conversation.messages.length > 0)
    .map(([id]) => id);
}

export function reloadClearedConversations(ids: string[], session: Session): void {
  if (!session.isCurrent()) return;
  const { conversations } = useAppStore.getState();
  for (const id of ids) {
    if (conversations[id]?.messages.length === 0) void loadConversation(id).catch(() => undefined);
  }
}

async function readStartUp(session: Session): Promise<void> {
  const store = useAppStore.getState();
  // The memberships as they stood when the request left: the response cannot
  // speak for groups created, removed or accepted after this point.
  const groupsAtRequest = store.groups;
  const epoch = blockListEpoch;
  store.setBootstrapLoading();
  void loadHostedRooms();
  // Tracked and coalesced with the realtime handler's refresh; the store
  // action makes apply order against applyLedgerBootstrap irrelevant.
  void loadMyOpenRooms();

  const early = startEarlyReads();

  let wire: SealedLedgerBootstrap;
  let data;
  let blockedUsers: Person[] | null;
  // A portfolio read whose request leaves after this one is reused only when the bootstrap changes no metadata by value,
  // so a portfolio request that reaches the server first can only miss a change the bootstrap also did not show.
  const requestMark = allGroupsRequestMark();
  try {
    [wire, blockedUsers] = await Promise.all([
      readSealedBootstrap(),
      readUserBlocks().catch(() => null),
    ]);
    data = await openLedgerBootstrap(wire);
  } catch (error) {
    // A failed read must not clear projections; it records why and rethrows so
    // the caller can retry.
    if (!session.isCurrent()) return;
    if (isAbandonedRequest(error)) {
      if (document.visibilityState === "visible") void catchUpStartUp().catch(() => undefined);
      return;
    }
    useAppStore
      .getState()
      .setBootstrapError(error instanceof RequestError ? error.code : "unknown");
    throw error;
  }

  // The account may have been replaced, signed out, or the root torn down
  // while this request was in flight; publishing then would resurrect data
  // belonging to a previous session.
  if (!session.isCurrent()) return;
  const state = useAppStore.getState();
  const startedOver = data.groups.flatMap((meta) =>
    dropGroupInvitedAgain(meta, groupsAtRequest[meta.group.id]) ? [meta.group.id] : [],
  );
  const loadedIds = loadedConversationIds();
  if (blockedUsers !== null && blockListEpoch === epoch) state.applyUserBlocks(blockedUsers);
  state.applyLedgerBootstrap(data, Object.keys(groupsAtRequest).filter((id) => !startedOver.includes(id)));
  for (const id of startedOver) {
    if (readInFlight(groupReadKey(id))) void readGroup(id).catch(() => undefined);
  }
  reloadClearedConversations(loadedIds, session);
  const kept = useAppStore.getState().groups;
  fenceDroppedGroupReads(Object.keys(state.groups).filter((id) => kept[id] === undefined), state);
  const metadataChanged = Object.keys(kept).length !== Object.keys(state.groups).length
    || Object.entries(kept).some(([id, group]) => !sameGroupMetadata(state.groups[id], group));
  void loadVisibleGroups(metadataChanged ? null : requestMark, { ...early, sealed: wire.groups, shown: kept });
}

export function startUp(): Promise<void> {
  const session = currentSession();
  if (bootstrapInFlight === null || bootstrapInFlight.session !== session) {
    const entry: { session: Session; promise: Promise<void> } = {
      session,
      promise: readStartUp(session).finally(() => {
        // Clear only this request's entry: a newer generation's request must
        // survive an older one settling late.
        if (bootstrapInFlight === entry) bootstrapInFlight = null;
      }),
    };
    bootstrapInFlight = entry;
  }
  return bootstrapInFlight.promise;
}

export function catchUpStartUp(): Promise<void> {
  const session = currentSession();
  const current = bootstrapInFlight;
  if (current === null || current.session !== session) return startUp();

  const pending = bootstrapPending;
  if (pending !== null && pending.session === session) return pending.promise;

  const entry: { session: Session; promise: Promise<void> } = {
    session,
    promise: current.promise
      .catch(() => undefined)
      .then(() => {
        // Free the slot the moment this follow-up's read starts, not when it
        // settles: a call made during the read must queue behind it, not share
        // a read that already left.
        if (bootstrapPending === entry) bootstrapPending = null;
        if (!session.isCurrent()) return;
        return startUp();
      }),
  };
  bootstrapPending = entry;
  return entry.promise;
}

async function startUpIfStale(maxAgeMs = 60_000): Promise<void> {
  const { bootstrapStatus, lastBootstrapAt } = useAppStore.getState();
  const abandoned = bootstrapStatus === "loading" && bootstrapInFlight === null;
  if (!abandoned && lastBootstrapAt !== null) {
    const elapsed = Date.now() - Date.parse(lastBootstrapAt);
    if (!Number.isNaN(elapsed) && elapsed < maxAgeMs) {
      return;
    }
  }
  await startUp();
}

export function startUpWhenVisible(onError: (error: unknown) => void): () => void {
  if (typeof document === "undefined") {
    return () => {};
  }

  const handleVisibilityChange = () => {
    if (document.visibilityState !== "visible") return;
    startUpIfStale().catch(onError);
  };

  document.addEventListener("visibilitychange", handleVisibilityChange);
  return () => {
    document.removeEventListener("visibilitychange", handleVisibilityChange);
  };
}
