import type { RealtimeChannel } from "@supabase/supabase-js";
import { decodeSealedRoomSummary } from "@/lib/ledger/decode-sealed-room";
import { exactKeys, isRecord } from "@/lib/ledger/decode-expense";
import type { AssignmentRoomSummary } from "@/types/assignment-room";
import { useAppStore } from "@/stores/app-store";
import type { AppState } from "@/stores/app-store";
import { mergeConversation } from "@/stores/app-store-merge";
import {
  invalidateChatReconciliation,
  isMalformedHint,
  reconcileChat,
} from "./chat-reconcile";
import type { ChatLastMessage, ChatMessage, GroupSnapshot } from "@/types/ledger";
import { catchUpBootstrap } from "./bootstrap";
import { handleBlocksChanged } from "./user-blocks";
import { getAuthGeneration, getSupabase } from "./client";
import { refreshGroup, refreshMyOpenAssignmentRooms } from "./refresh";
import { openListedRoomSummary } from "./sealed-room-summary";
import { decodeChatMessage } from "@/lib/ledger/decode";

interface LedgerBroadcastPayload {
  group_id: string;
  ledger_version: number;
  event_id: number;
}

function parseLedgerPayload(raw: unknown): LedgerBroadcastPayload | null {
  if (typeof raw !== "object" || raw === null) return null;
  if (!("group_id" in raw && "ledger_version" in raw && "event_id" in raw)) {
    return null;
  }
  const { group_id, ledger_version, event_id } = raw;
  if (
    typeof group_id !== "string" ||
    typeof ledger_version !== "number" ||
    typeof event_id !== "number" ||
    !Number.isFinite(ledger_version) ||
    !Number.isFinite(event_id)
  ) {
    return null;
  }
  return { group_id, ledger_version, event_id };
}

interface MembershipBroadcastPayload {
  group_id: string;
}

export function parseMembershipPayload(
  raw: unknown,
): MembershipBroadcastPayload | null {
  if (typeof raw !== "object" || raw === null) return null;
  if (!("group_id" in raw)) return null;
  const { group_id } = raw;
  if (typeof group_id !== "string") return null;
  return { group_id };
}

export function shouldRefreshGroup(
  snapshot: GroupSnapshot | undefined,
  payload: unknown,
): boolean {
  const parsed = parseLedgerPayload(payload);
  if (!parsed) return false;
  if (!snapshot) return true;
  return (
    parsed.ledger_version > snapshot.group.ledgerVersion ||
    parsed.event_id > snapshot.lastEventId
  );
}

function chatPreview(message: ChatMessage): ChatLastMessage {
  const { senderId, createdAt, sender } = message;
  if (message.erased) return { senderId, createdAt, sender, erased: true, content: null };
  if (message.content === null) {
    return { senderId, createdAt, sender, erased: false, content: null, status: message.status };
  }
  return { senderId, createdAt, sender, erased: false, content: message.content };
}

export function mergeChatBroadcast(
  state: AppState,
  groupId: string,
  message: ChatMessage,
): Partial<AppState> {
  if (state.blockedUsers.some((user) => user.id === message.senderId)) return {};
  const existingConv = state.conversations[groupId];
  const isDuplicate =
    existingConv?.messages.some(
      (m) => m.id === message.id || m.clientId === message.clientId,
    ) ?? false;

  const patch: Partial<AppState> = {};

  if (isDuplicate || !message.erased) {
    patch.conversations = {
      ...state.conversations,
      [groupId]: mergeConversation(
        existingConv,
        { kind: "broadcast", messages: [message], events: [] },
        state.me?.id ?? null,
      ),
    };
  }

  const existingGroup = state.groups[groupId];
  if (existingGroup) {
    const prior = existingGroup.lastMessage;
    const replacesPreview =
      prior === null ||
      message.createdAt > prior.createdAt ||
      (message.createdAt === prior.createdAt && (!prior.erased || message.erased));
    const nextPreview = replacesPreview ? chatPreview(message) : prior;

    const updatedGroup: GroupSnapshot = {
      ...existingGroup,
      lastMessage: nextPreview,
      unreadCount:
        !isDuplicate && !message.erased && message.senderId !== state.me?.id
          ? existingGroup.unreadCount + 1
          : existingGroup.unreadCount,
    };

    patch.groups = {
      ...state.groups,
      [groupId]: updatedGroup,
    };
  }

  return patch;
}

function handleLedgerBroadcast(groupId: string, payload: unknown): void {
  const snapshot = useAppStore.getState().groups[groupId];
  if (shouldRefreshGroup(snapshot, payload)) {
    void refreshGroup(groupId).catch(() => {});
  }
}

export async function parseAssignmentRoomBroadcast(raw: unknown): Promise<AssignmentRoomSummary | null> {
  if (!isRecord(raw)) return null;
  if (!exactKeys(raw, ["room"], [], ["id"]).ok) return null;
  const decoded = decodeSealedRoomSummary(raw.room);
  return decoded.ok ? openListedRoomSummary(decoded.value) : null;
}

interface ChatSubscription {
  count: number;
}

async function handleUserRoomBroadcast(payload: unknown, authGeneration: number): Promise<void> {
  if (getAuthGeneration() !== authGeneration) return;
  const room = await parseAssignmentRoomBroadcast(payload);
  if (room === null || getAuthGeneration() !== authGeneration) return;
  // New-target rooms carry no group id, so there is no group to check.
  if (room.groupId !== null && !useAppStore.getState().groups[room.groupId]) return;
  useAppStore.getState().applyAssignmentRoomSummaries([room]);
}

const activeChatSubscriptions = new Map<string, ChatSubscription>();
let userTopicSubscribed = false;

function onUserTopicJoined(): void {
  userTopicSubscribed = true;
  for (const groupId of activeChatSubscriptions.keys()) {
    reconcileChat(groupId);
  }
  void refreshMyOpenAssignmentRooms();
}

function catchUpMemberships(): void {
  void catchUpBootstrap().catch(() => {});
}

function handleMembershipBroadcast(payload: unknown): void {
  if (!parseMembershipPayload(payload)) return;
  catchUpMemberships();
}

function onRecovery(onRecovered: () => void): (status: string) => void {
  let lost = false;
  return (status) => {
    if (status !== "SUBSCRIBED") {
      lost = true;
      return;
    }
    if (!lost) return;
    lost = false;
    onRecovered();
  };
}

type ApprovalHint = (requestId: string | null) => void;

function userTopic(userId: string): RealtimeChannel {
  return getSupabase().channel(`user:${userId}`, { config: { private: true } });
}

function bindDeviceApproval(channel: RealtimeChannel, onHint: ApprovalHint): RealtimeChannel {
  return channel.on("broadcast", { event: "device_approval" }, ({ payload }) => {
    if (!isRecord(payload) || !exactKeys(payload, ["request_id"], [], ["id"]).ok) return;
    const id = payload.request_id;
    if (typeof id === "string" && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(id)) onHint(id);
  });
}

const pendingLeaves = new Set<Promise<unknown>>();
// realtime-js hands every caller the same channel object for a topic, so a removal by one
// owner strands the others' bindings: each owner listens here and binds again.
const channelLeftListeners = new Set<(channel: RealtimeChannel) => void>();

// realtime-js ignores connect() while the socket closes, and removing the last channel closes it.
// A join issued in that window is never sent, so a leave completes only once the close has finished.
async function waitForSocketClose(): Promise<void> {
  while (getSupabase().realtime.isDisconnecting()) {
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 10);
    await promise;
  }
}

export function leaveChannel(channel: RealtimeChannel): Promise<unknown> {
  const left: Promise<unknown> = getSupabase()
    .removeChannel(channel)
    .then(waitForSocketClose)
    .finally(() => {
      pendingLeaves.delete(left);
      for (const listener of channelLeftListeners) listener(channel);
    });
  pendingLeaves.add(left);
  return left;
}

export function pendingLeavesSettled(): Promise<unknown> | null {
  return pendingLeaves.size > 0 ? Promise.allSettled(pendingLeaves) : null;
}

export function subscribeDeviceApproval(userId: string, onHint: ApprovalHint): () => void {
  const auth = getAuthGeneration();
  let stopped = false;
  let joined = false;
  let channel: RealtimeChannel | null = null;
  const hint: ApprovalHint = (id) => {
    if (!stopped && getAuthGeneration() === auth) onHint(id);
  };
  const open = (): void => {
    if (stopped || channel !== null || getAuthGeneration() !== auth) return;
    if (pendingLeaves.size > 0) {
      void Promise.allSettled(pendingLeaves).then(open);
      return;
    }
    channel = bindDeviceApproval(userTopic(userId), hint).subscribe((status) => {
      const subscribed = status === "SUBSCRIBED";
      if (subscribed && !joined) hint(null);
      joined = subscribed;
    });
  };
  const onChannelLeft = (left: RealtimeChannel): void => {
    if (left !== channel) return;
    channel = null;
    joined = false;
    open();
  };
  channelLeftListeners.add(onChannelLeft);
  open();
  const onVisible = () => {
    if (document.visibilityState === "visible") hint(null);
  };
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    stopped = true;
    channelLeftListeners.delete(onChannelLeft);
    document.removeEventListener("visibilitychange", onVisible);
    if (channel) void leaveChannel(channel);
  };
}

interface JoinPass {
  generation: number;
  pending: Set<symbol>;
  tokensByGroup: Map<string, symbol>;
  joinedGroupIds: Set<string>;
  joinedUser: boolean;
}

export function startRealtime(): () => void {
  const channels = new Map<string, RealtimeChannel>();
  let userChannel: RealtimeChannel | null = null;
  let userChannelUserId: string | null = null;
  let passes: JoinPass[] = [];
  let stopped = false;

  function settlePass(
    pass: JoinPass,
    token: symbol,
    subscribed: boolean,
    groupId: string | null,
  ): void {
    if (stopped || !pass.pending.delete(token)) return;
    if (subscribed) {
      if (groupId === null) pass.joinedUser = true;
      else pass.joinedGroupIds.add(groupId);
    }
    if (pass.pending.size > 0) return;
    passes = passes.filter((candidate) => candidate !== pass);
    if (getAuthGeneration() !== pass.generation) return;
    if (pass.joinedUser || pass.joinedGroupIds.size > 1) {
      catchUpMemberships();
      return;
    }
    const [only] = pass.joinedGroupIds;
    if (only !== undefined) void refreshGroup(only).catch(() => {});
  }

  function dropGroupFromPasses(groupId: string): void {
    for (const pass of passes) {
      const token = pass.tokensByGroup.get(groupId);
      if (token === undefined) continue;
      pass.tokensByGroup.delete(groupId);
      pass.joinedGroupIds.delete(groupId);
      settlePass(pass, token, false, null);
    }
  }

  function syncChannels(): void {
    passes = passes.filter((candidate) => candidate.generation === getAuthGeneration());
    const desiredIds = new Set(useAppStore.getState().groupOrder);

    for (const [id, ch] of channels) {
      if (!desiredIds.has(id)) {
        dropGroupFromPasses(id);
        void getSupabase().removeChannel(ch);
        channels.delete(id);
      }
    }

    // One catch-up per pass. Every channel created here reports a first status
    // (SUBSCRIBED, CHANNEL_ERROR, TIMED_OUT, or CLOSED when removed), so a slow
    // channel delays only its own pass.
    const pass: JoinPass = {
      generation: getAuthGeneration(),
      pending: new Set(),
      tokensByGroup: new Map(),
      joinedGroupIds: new Set(),
      joinedUser: false,
    };

    for (const id of desiredIds) {
      if (channels.has(id)) continue;
      const token = Symbol();
      pass.pending.add(token);
      pass.tokensByGroup.set(id, token);
      const authGeneration = pass.generation;
      const handleRecovery = onRecovery(() => {
        void refreshGroup(id).catch(() => {});
      });
      const ch = getSupabase()
        .channel(`group:${id}`, { config: { private: true } })
        .on("broadcast", { event: "ledger" }, ({ payload }) => {
          handleLedgerBroadcast(id, payload);
        })
        .on("broadcast", { event: "chat_activity" }, () => {
          // Wakes conversation previews and unread badges through the one
          // coalesced group refresh; never a per-event query burst.
          void refreshGroup(id).catch(() => {});
        })
        .subscribe((status) => {
          if (getAuthGeneration() !== authGeneration) return;
          handleRecovery(status);
          settlePass(pass, token, status === "SUBSCRIBED", id);
        });
      channels.set(id, ch);
    }

    const meId = useAppStore.getState().me?.id ?? null;
    if (meId !== userChannelUserId) {
      if (userChannel) {
        void getSupabase().removeChannel(userChannel);
        userChannel = null;
      }
      userChannelUserId = meId;
      userTopicSubscribed = false;
      if (meId) {
        const token = Symbol();
        pass.pending.add(token);
        const authGeneration = pass.generation;
        const handleRecovery = onRecovery(catchUpMemberships);
        userChannel = getSupabase()
          .channel(`user:${meId}`, { config: { private: true } })
          .on("broadcast", { event: "membership" }, ({ payload }) => {
            handleMembershipBroadcast(payload);
          })
          .on("broadcast", { event: "message" }, ({ payload }) => {
            handleUserChatBroadcast(payload, authGeneration);
          })
          .on("broadcast", { event: "assignment_room" }, ({ payload }) =>
            handleUserRoomBroadcast(payload, authGeneration).catch((error: unknown) =>
              console.error("[assignment-room] a broadcast could not be applied:", error),
            ),
          )
          .on("broadcast", { event: "blocks_changed" }, () => {
            handleBlocksChanged();
          })
          .subscribe((status) => {
            if (getAuthGeneration() !== authGeneration) return;
            if (status === "SUBSCRIBED") {
              if (!userTopicSubscribed) onUserTopicJoined();
            } else {
              userTopicSubscribed = false;
            }
            handleRecovery(status);
            settlePass(pass, token, status === "SUBSCRIBED", null);
          });
      }
    }

    if (pass.pending.size > 0) passes.push(pass);
  }

  let lastOrder = useAppStore.getState().groupOrder;
  let lastMeId = useAppStore.getState().me?.id ?? null;

  const unsubscribe = useAppStore.subscribe((state) => {
    const nextMeId = state.me?.id ?? null;
    if (state.groupOrder !== lastOrder || nextMeId !== lastMeId) {
      lastOrder = state.groupOrder;
      lastMeId = nextMeId;
      syncChannels();
    }
  });

  syncChannels();

  return () => {
    stopped = true;
    passes = [];
    unsubscribe();
    userTopicSubscribed = false;
    if (userChannel) {
      void getSupabase().removeChannel(userChannel);
    }
    userChannel = null;
    userChannelUserId = null;
    for (const ch of channels.values()) {
      void getSupabase().removeChannel(ch);
    }
    channels.clear();
  };
}

export function subscribeChat(groupId: string): () => void {
  const subscription = activeChatSubscriptions.get(groupId) ?? { count: 0 };
  subscription.count += 1;
  activeChatSubscriptions.set(groupId, subscription);
  reconcileChat(groupId);

  const authGeneration = getAuthGeneration();
  const handleVisibility = () => {
    if (
      document.visibilityState === "visible" &&
      getAuthGeneration() === authGeneration
    ) {
      reconcileChat(groupId);
    }
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibility);
  }

  let subscribed = true;
  return () => {
    if (!subscribed) return;
    subscribed = false;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleVisibility);
    }
    subscription.count -= 1;
    if (subscription.count > 0) return;
    activeChatSubscriptions.delete(groupId);
    invalidateChatReconciliation(groupId);
  };
}

interface UserChatBroadcastPayload {
  group_id: string;
  message: unknown;
}

function parseUserChatBroadcast(raw: unknown): UserChatBroadcastPayload | null {
  if (!isRecord(raw)) return null;
  if (!exactKeys(raw, ["group_id", "message"], [], ["id"]).ok) return null;
  if (typeof raw.group_id !== "string") return null;
  return { group_id: raw.group_id, message: raw.message };
}

function handleUserChatBroadcast(payload: unknown, authGeneration: number): void {
  if (getAuthGeneration() !== authGeneration) return;
  const parsed = parseUserChatBroadcast(payload);
  if (parsed === null || !useAppStore.getState().groups[parsed.group_id]) return;
  if (!activeChatSubscriptions.has(parsed.group_id)) return;
  const decoded = decodeChatMessage(parsed.message);
  if (!decoded.ok) return;
  const message = decoded.value;

  const reconcileStatus =
    useAppStore.getState().conversations[parsed.group_id]?.reconcile.status;
  if (reconcileStatus === "loading" || reconcileStatus === "error") {
    reconcileChat(parsed.group_id);
    return;
  }

  // A row older than everything we hold proves a gap the live stream cannot
  // fill, so schedule one coalesced reconciliation instead of a query burst.
  const gapped = !message.erased && isMalformedHint(parsed.group_id, message.createdAt);

  useAppStore
    .getState()
    .patch((state) => mergeChatBroadcast(state, parsed.group_id, message));

  if (gapped) reconcileChat(parsed.group_id);
}
