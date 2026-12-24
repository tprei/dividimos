import type { RealtimeChannel } from "@supabase/supabase-js";
import { z } from "zod/mini";
import { canonicalizeTimestamp } from "@/shared/kernel/timestamps";
import { SealedRoomSummarySchema } from "@/lib/ledger/decode-sealed-room";
import { decodeSealedChatRow } from "@/lib/ledger/decode-chat";
import type { ValidationResult } from "@/shared/kernel/result";
import { WireString } from "@/lib/wire";
import type { AssignmentRoomSummary } from "@/types/assignment-room";
import { useAppStore } from "@/stores/app-store";
import type { AppState } from "@/stores/app-store";
import { mergeConversation } from "@/conversations/domain/conversation-state";
import { mergeChatPreview } from "@/groups/domain/group-snapshot";
import {
  invalidateChatReconciliation,
  isMalformedHint,
  reconcileChat,
} from "./chat-reconcile";
import type { ChatMessage, ConversationReadWatermark } from "@/conversations/domain/message";
import type { ChatLastMessage, GroupSnapshot } from "@/groups/domain/group";
import type { WireIssue } from "../wire";
import { catchUpBootstrap } from "./bootstrap";
import { handleBlocksChanged } from "./user-blocks";
import { getSupabase } from "./client";
import { getAuthGeneration, onAuthGenerationChange } from "@/shared/backend/session";
import { logSyncFailure } from "./errors";
import { refreshGroup } from "@/groups/application/refresh-group";
import { refreshMyOpenAssignmentRooms } from "@/rooms/application/load-rooms";
import { refreshLockedLedgers } from "./encrypted-ledger-refresh";
import { syncLedgerPortfolio } from "./ledger-portfolio-sync";
import { openChatRows } from "./open-sealed-chat";
import { openListedRoomSummary } from "./sealed-room-summary";

const LedgerBroadcastSchema = z.object({
  group_id: WireString,
  ledger_version: z.number(),
  event_id: z.number(),
});

type LedgerBroadcastPayload = z.output<typeof LedgerBroadcastSchema>;

function parseLedgerPayload(raw: unknown): LedgerBroadcastPayload | null {
  const parsed = LedgerBroadcastSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const MembershipBroadcastSchema = z.object({ group_id: WireString });

type MembershipBroadcastPayload = z.output<typeof MembershipBroadcastSchema>;

export function parseMembershipPayload(
  raw: unknown,
): MembershipBroadcastPayload | null {
  const parsed = MembershipBroadcastSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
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

type ChatBroadcastRow = Pick<ChatMessage, "id" | "clientId" | "groupId" | "senderId" | "createdAt" | "erased">;

function sameChatRow(held: ChatMessage, row: ChatBroadcastRow): boolean {
  return held.id === row.id || held.clientId === row.clientId;
}

function matchesErasedPreview(prior: ChatLastMessage | null, row: ChatBroadcastRow): boolean {
  return prior?.erased === true && prior.senderId === row.senderId && prior.createdAt === row.createdAt;
}

function chatPreview(message: ChatMessage): ChatLastMessage {
  const { senderId, createdAt, sender } = message;
  if (message.erased) return { senderId, createdAt, sender, erased: true, content: null };
  if (message.content === null) {
    return { senderId, createdAt, sender, erased: false, content: null, status: message.status };
  }
  return { senderId, createdAt, sender, erased: false, content: message.content };
}

function isAfterWatermark(message: ChatMessage, watermark: ConversationReadWatermark | null): boolean {
  if (watermark === null) return true;
  if (message.id === watermark.lastReadMessageId) return false;
  // Compare the database ordering tuple at full timestamp precision.
  const at = canonicalizeTimestamp(message.createdAt, []);
  return at.ok && (
    at.value > watermark.lastReadAt ||
    (at.value === watermark.lastReadAt && message.id > watermark.lastReadMessageId)
  );
}

function senderBlocked(state: AppState, senderId: string): boolean {
  return state.blockedUsers.some((user) => user.id === senderId);
}

export function mergeChatBroadcast(
  state: AppState,
  groupId: string,
  message: ChatMessage,
): Partial<AppState> {
  if (message.groupId !== groupId || !Object.hasOwn(state.groups, groupId) || senderBlocked(state, message.senderId)) {
    return {};
  }
  const group = state.groups[groupId];
  const existing = state.conversations[groupId];
  const held = existing?.messages.find((row) => sameChatRow(row, message));
  const prior = group.lastMessage;
  if (!message.erased && (held?.erased || matchesErasedPreview(prior, message))) return {};

  const replacePreview = prior === null || message.createdAt > prior.createdAt || (
    message.createdAt === prior.createdAt && (!prior.erased || message.erased)
  );
  const lastMessage = replacePreview ? mergeChatPreview(prior, chatPreview(message)) : prior;
  const unread = held === undefined && !message.erased && message.senderId !== state.me?.id
    && isAfterWatermark(message, existing?.readWatermark ?? null);
  return {
    conversations: {
      ...state.conversations,
      // Even an unseen tombstone must survive a late live copy or page.
      [groupId]: mergeConversation(existing, { kind: "broadcast", messages: [message], events: [] }, state.me?.id ?? null),
    },
    groups: lastMessage === prior && !unread ? state.groups : {
      ...state.groups,
      [groupId]: { ...group, lastMessage, unreadCount: group.unreadCount + Number(unread) },
    },
  };
}

function handleLedgerBroadcast(groupId: string, payload: unknown): void {
  const snapshot = useAppStore.getState().groups[groupId];
  if (shouldRefreshGroup(snapshot, payload)) {
    void refreshGroup(groupId).catch(() => {});
  }
}

const AssignmentRoomBroadcastSchema = z.strictObject({
  room: SealedRoomSummarySchema,
  id: z.optional(z.unknown()),
});

export async function parseAssignmentRoomBroadcast(raw: unknown): Promise<AssignmentRoomSummary | null> {
  const parsed = AssignmentRoomBroadcastSchema.safeParse(raw);
  return parsed.success ? openListedRoomSummary(parsed.data.room) : null;
}

interface UserChatTopic {
  viewerId: string;
  isCurrent: () => boolean;
}

interface ChatSubscription {
  count: number;
  history: number;
}

interface ChatBroadcastScope extends UserChatTopic {
  groupId: string;
  subscription: ChatSubscription;
}

function hasChatAccess(state: AppState, scope: ChatBroadcastScope): boolean {
  return scope.isCurrent() && state.me?.id === scope.viewerId
    && activeChatSubscriptions.get(scope.groupId) === scope.subscription
    && Object.hasOwn(state.groups, scope.groupId)
    && state.groups[scope.groupId].members.some((member) => member.userId === scope.viewerId && member.status === "accepted");
}

const ChatBroadcastPreflightSchema = z.strictObject({
  group_id: WireString,
  message: z.unknown(),
  id: z.optional(z.unknown()),
});

function preflightChatBroadcast<Row extends ChatBroadcastRow>(
  raw: unknown,
  topic: UserChatTopic,
  decode: (raw: unknown) => ValidationResult<Row, WireIssue>,
): { scope: ChatBroadcastScope; row: Row } | null {
  if (!topic.isCurrent()) return null;
  const parsed = ChatBroadcastPreflightSchema.safeParse(raw);
  if (!parsed.success) return null;
  const groupId = parsed.data.group_id;
  const subscription = activeChatSubscriptions.get(groupId);
  if (subscription === undefined) return null;
  const scope = { ...topic, groupId, subscription };
  const state = useAppStore.getState();
  if (!hasChatAccess(state, scope)) return null;

  const decoded = decode(parsed.data.message);
  if (!decoded.ok || decoded.value.groupId !== groupId || senderBlocked(state, decoded.value.senderId)) return null;
  const row = decoded.value;
  if (!row.erased && (
    matchesErasedPreview(state.groups[groupId].lastMessage, row) ||
    state.conversations[groupId]?.messages.some((held) => held.erased && sameChatRow(held, row))
  )) return null;
  return { scope, row };
}

function chatBehind(state: AppState, groupId: string): boolean {
  const status = state.conversations[groupId]?.reconcile.status;
  return status === "loading" || status === "error";
}

function publishChatBroadcast(scope: ChatBroadcastScope, message: ChatMessage): void {
  const state = useAppStore.getState();
  if (!hasChatAccess(state, scope) || senderBlocked(state, message.senderId)) return;
  const { groupId } = scope;
  const behind = chatBehind(state, groupId);
  if (behind && !message.erased) {
    reconcileChat(groupId);
    return;
  }
  const patch = mergeChatBroadcast(state, groupId, message);
  if (patch.conversations === undefined) return;

  // An out-of-window tombstone retained in the row list must not hide a
  // gap in the fetched window. Repeats already in the list prove no gap.
  const conv = state.conversations[groupId];
  const floor = conv?.messagesComplete ? null : conv?.messageCursor;
  const gapped = !message.erased && (
    isMalformedHint(groupId, message.createdAt) || (
      floor != null && message.createdAt < floor.createdAt && !conv?.messages.some((row) => sameChatRow(row, message))
    )
  );
  state.patch(() => patch);
  // Live rows never move the read boundary; only a reconcile proves the prefix is gap-free.
  const incoming = !message.erased && message.senderId !== state.me?.id;
  if ((behind || gapped || incoming) && hasChatAccess(useAppStore.getState(), scope)) reconcileChat(groupId);
}

export async function handleUserChatBroadcast(payload: unknown, topic: UserChatTopic): Promise<void> {
  const prepared = preflightChatBroadcast(payload, topic, decodeSealedChatRow);
  if (prepared === null) return;
  const { scope, row } = prepared;
  if (row.erased) {
    const { id, clientId, groupId, senderId, createdAt, sender } = row;
    publishChatBroadcast(scope, { id, clientId, groupId, senderId, createdAt, sender, erased: true, content: null });
    return;
  }
  if (chatBehind(useAppStore.getState(), scope.groupId)) {
    reconcileChat(scope.groupId);
    return;
  }

  // Remember access lost during opening even if membership or the block list
  // is restored before the Promise returns. A reopened chat has a new token.
  let accessLost = false;
  const stop = useAppStore.subscribe((state) => {
    if (!accessLost && (!hasChatAccess(state, scope) || senderBlocked(state, row.senderId))) accessLost = true;
  });
  try {
    const [opened] = await openChatRows([row]);
    if (!accessLost && opened !== undefined) publishChatBroadcast(scope, opened);
  } finally {
    stop();
  }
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
let conversationListWatchers = 0;

function onUserTopicJoined(): void {
  userTopicSubscribed = true;
  for (const [groupId, subscription] of activeChatSubscriptions) {
    if (subscription.history > 0) reconcileChat(groupId);
  }
  if (conversationListWatchers > 0) void syncLedgerPortfolio().catch(() => undefined);
  void refreshMyOpenAssignmentRooms();
}

function catchUpMemberships(): void {
  void catchUpBootstrap().catch(() => {});
}

function refreshLockedInBackground(origin: string): void {
  void refreshLockedLedgers().catch((error: unknown) =>
    logSyncFailure(`[${origin}] a locked ledger refresh failed:`, error),
  );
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

const DeviceApprovalPayloadSchema = z.strictObject({
  request_id: WireString.check(z.regex(/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i)),
  id: z.optional(z.unknown()),
});

function bindDeviceApproval(channel: RealtimeChannel, onHint: ApprovalHint): RealtimeChannel {
  return channel.on("broadcast", { event: "device_approval" }, ({ payload }) => {
    const parsed = DeviceApprovalPayloadSchema.safeParse(payload);
    if (parsed.success) onHint(parsed.data.request_id);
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

export function startRealtime(onApprovalHint?: ApprovalHint): () => void {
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
    // realtime-js returns a topic's channel while it is still leaving, and that channel never
    // rejoins: open nothing until every pending leave has settled.
    if (pendingLeaves.size > 0) {
      void Promise.allSettled(pendingLeaves).then(() => {
        if (!stopped) syncChannels();
      });
      return;
    }
    passes = passes.filter((candidate) => candidate.generation === getAuthGeneration());
    const desiredIds = new Set(useAppStore.getState().groupOrder);

    for (const [id, ch] of channels) {
      if (!desiredIds.has(id)) {
        dropGroupFromPasses(id);
        void leaveChannel(ch);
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
        .on("broadcast", { event: "keyring" }, () => {
          if (getAuthGeneration() === authGeneration) refreshLockedInBackground("keyring");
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
        void leaveChannel(userChannel);
        userChannel = null;
      }
      userChannelUserId = meId;
      userTopicSubscribed = false;
      if (meId) {
        const token = Symbol();
        pass.pending.add(token);
        const authGeneration = pass.generation;
        const handleRecovery = onRecovery(catchUpMemberships);
        const hint: ApprovalHint = (id) => {
          if (stopped || userChannelUserId !== meId || getAuthGeneration() !== authGeneration) return;
          onApprovalHint?.(id);
          if (id !== null) refreshLockedInBackground("device-approval");
        };
        const channel = userTopic(meId);
        const chatTopic: UserChatTopic = {
          viewerId: meId,
          isCurrent: () => !stopped && userChannel === channel && getAuthGeneration() === authGeneration,
        };
        userChannel = bindDeviceApproval(channel, hint)
          .on("broadcast", { event: "membership" }, ({ payload }) => {
            handleMembershipBroadcast(payload);
          })
          .on("broadcast", { event: "sealed_message" }, ({ payload }) =>
            handleUserChatBroadcast(payload, chatTopic).catch((error: unknown) =>
              logSyncFailure("[chat] a sealed chat broadcast could not be applied:", error),
            ),
          )
          .on("broadcast", { event: "assignment_room" }, ({ payload }) =>
            handleUserRoomBroadcast(payload, authGeneration).catch((error: unknown) =>
              logSyncFailure("[assignment-room] a broadcast could not be applied:", error),
            ),
          )
          .on("broadcast", { event: "blocks_changed" }, () => {
            handleBlocksChanged();
          })
          .on("broadcast", { event: "keyring" }, () => {
            if (getAuthGeneration() === authGeneration) refreshLockedInBackground("keyring");
          })
          .subscribe((status) => {
            if (getAuthGeneration() !== authGeneration) return;
            if (status === "SUBSCRIBED") {
              if (!userTopicSubscribed) {
                onUserTopicJoined();
                hint(null);
              }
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

  function closeChannels(): Promise<unknown> {
    passes = [];
    userTopicSubscribed = false;
    const removals = [...(userChannel ? [userChannel] : []), ...channels.values()].map(
      (channel) => leaveChannel(channel),
    );
    userChannel = null;
    userChannelUserId = null;
    channels.clear();
    return Promise.allSettled(removals);
  }

  // Handlers capture the generation they were bound under, so a generation
  // change rebinds every topic. The topic is opened again only after the old
  // channel left: reopening it earlier would hand back the leaving channel.
  const stopRebinding = onAuthGenerationChange(() => {
    void closeChannels().then(() => {
      if (!stopped) syncChannels();
    });
  });

  const onChannelLeft = (left: RealtimeChannel): void => {
    if (stopped || left !== userChannel) return;
    userChannel = null;
    userChannelUserId = null;
    userTopicSubscribed = false;
    syncChannels();
  };
  channelLeftListeners.add(onChannelLeft);

  syncChannels();

  return () => {
    stopped = true;
    stopRebinding();
    channelLeftListeners.delete(onChannelLeft);
    unsubscribe();
    void closeChannels();
  };
}

function holdChat(groupId: string, history: boolean): () => void {
  const subscription = activeChatSubscriptions.get(groupId) ?? { count: 0, history: 0 };
  subscription.count += 1;
  if (history) subscription.history += 1;
  activeChatSubscriptions.set(groupId, subscription);

  let held = true;
  return () => {
    if (!held) return;
    held = false;
    subscription.count -= 1;
    if (history) subscription.history -= 1;
    if (subscription.count > 0) return;
    activeChatSubscriptions.delete(groupId);
    invalidateChatReconciliation(groupId);
  };
}

export function subscribeChat(groupId: string): () => void {
  const release = holdChat(groupId, true);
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
    release();
  };
}

export function watchConversationList(groupIds: readonly string[]): () => void {
  const releases = groupIds.map((groupId) => holdChat(groupId, false));
  conversationListWatchers += 1;
  void syncLedgerPortfolio().catch(() => undefined);

  const authGeneration = getAuthGeneration();
  const handleVisibility = () => {
    if (document.visibilityState === "visible" && getAuthGeneration() === authGeneration) {
      void syncLedgerPortfolio().catch(() => undefined);
    }
  };
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibility);
  }

  let watching = true;
  return () => {
    if (!watching) return;
    watching = false;
    conversationListWatchers -= 1;
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleVisibility);
    }
    for (const release of releases) release();
  };
}
