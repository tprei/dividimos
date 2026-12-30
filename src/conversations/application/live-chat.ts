import { hasLoadedHistory } from "@/conversations/domain/chat-history";
import { mergeConversation } from "@/conversations/domain/conversation-state";
import type { ConversationReadWatermark } from "@/conversations/domain/message";
import { mergeChatPreview } from "@/groups/domain/group-snapshot";
import type { ChatMessage, ChatLastMessage } from "@/groups/domain/message";
import type { ValidationResult } from "@/shared/kernel/result";
import { WireString, type WireIssue } from "@/shared/kernel/wire";
import { openChatRows } from "@/groups/application/open-messages";
import { catchUpChat, isMalformedHint, invalidateChatCatchUp } from "@/conversations/application/catch-up-chat";
import { decodeSealedChatRow } from "@/groups/infrastructure/message-wire";
import { canonicalizeTimestamp } from "@/shared/kernel/timestamps";
import { type AppState, useAppStore } from "@/store/app-store";
import { conversationReadKey } from "@/store/read-keys";
import * as z from "zod/mini";
import { loadAllGroups } from "@/conversations/application/load-all-groups";
import { currentSession } from "@/shared/backend/session";
import { isAcceptedMember } from "@/groups/domain/membership";

export type ChatBroadcastRow = Pick<ChatMessage, "id" | "clientId" | "groupId" | "senderId" | "createdAt" | "erased">;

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
  return (
    at.ok &&
    (at.value > watermark.lastReadAt || (at.value === watermark.lastReadAt && message.id > watermark.lastReadMessageId))
  );
}

function senderBlocked(state: AppState, senderId: string): boolean {
  return state.blockedUsers.some((user) => user.id === senderId);
}

export function mergeChatBroadcast(state: AppState, groupId: string, message: ChatMessage): Partial<AppState> {
  if (message.groupId !== groupId || !Object.hasOwn(state.groups, groupId) || senderBlocked(state, message.senderId)) {
    return {};
  }
  const group = state.groups[groupId];
  const existing = state.conversations[groupId];
  const held = existing?.messages.find((row) => sameChatRow(row, message));
  const prior = group.lastMessage;
  if (!message.erased && (held?.erased || matchesErasedPreview(prior, message))) return {};

  const replacePreview =
    prior === null ||
    message.createdAt > prior.createdAt ||
    (message.createdAt === prior.createdAt && (!prior.erased || message.erased));
  const lastMessage = replacePreview ? mergeChatPreview(prior, chatPreview(message)) : prior;
  const unread =
    held === undefined &&
    !message.erased &&
    message.senderId !== state.me?.id &&
    isAfterWatermark(message, existing?.readWatermark ?? null);
  return {
    conversations: {
      ...state.conversations,
      // Even an unseen tombstone must survive a late live copy or page.
      [groupId]: mergeConversation(
        existing,
        { kind: "broadcast", messages: [message], events: [] },
        state.me?.id ?? null,
      ),
    },
    groups:
      lastMessage === prior && !unread
        ? state.groups
        : {
            ...state.groups,
            [groupId]: { ...group, lastMessage, unreadCount: group.unreadCount + Number(unread) },
          },
  };
}

export interface UserChatTopic {
  viewerId: string;
  isCurrent: () => boolean;
}

export interface ChatSubscription {
  count: number;
  history: number;
}

interface ChatBroadcastScope extends UserChatTopic {
  groupId: string;
  subscription: ChatSubscription;
}

function hasChatAccess(state: AppState, scope: ChatBroadcastScope): boolean {
  return (
    scope.isCurrent() &&
    state.me?.id === scope.viewerId &&
    activeChatSubscriptions.get(scope.groupId) === scope.subscription &&
    Object.hasOwn(state.groups, scope.groupId) &&
    isAcceptedMember(state.groups[scope.groupId].members, scope.viewerId)
  );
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
  if (
    !row.erased &&
    (matchesErasedPreview(state.groups[groupId].lastMessage, row) ||
      state.conversations[groupId]?.messages.some((held) => held.erased && sameChatRow(held, row)))
  )
    return null;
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
    catchUpChat(groupId);
    return;
  }
  const patch = mergeChatBroadcast(state, groupId, message);
  if (patch.conversations === undefined) return;

  // An out-of-window tombstone retained in the row list must not hide a
  // gap in the fetched window. Repeats already in the list prove no gap.
  const conv = state.conversations[groupId];
  const floor = conv?.messagesComplete ? null : conv?.messageCursor;
  const gapped =
    !message.erased &&
    (isMalformedHint(groupId, message.createdAt) ||
      (floor != null &&
        message.createdAt < floor.createdAt &&
        !conv?.messages.some((row) => sameChatRow(row, message))));
  state.patch(() => patch);
  // Live rows never move the read boundary; only a reconcile proves the prefix is gap-free.
  const incoming = !message.erased && message.senderId !== state.me?.id;
  if ((behind || gapped || incoming) && hasChatAccess(useAppStore.getState(), scope)) catchUpChat(groupId);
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
    catchUpChat(scope.groupId);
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

const activeChatSubscriptions = new Map<string, ChatSubscription>();
let conversationListWatchers = 0;

/** Broadcasts sent while the topic was not joined are lost, so every watched chat reads what it missed. */
export function catchUpWatchedChats(): void {
  for (const [groupId, subscription] of activeChatSubscriptions) {
    if (subscription.history > 0) catchUpChat(groupId);
  }
  if (conversationListWatchers > 0) void loadAllGroups().catch(() => undefined);
}

export function catchUpWatchedChat(groupId: string): void {
  if ((activeChatSubscriptions.get(groupId)?.history ?? 0) > 0) catchUpChat(groupId);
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
    invalidateChatCatchUp(groupId);
  };
}

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

/** A chat that already shows messages gives no sign that catching up failed, so it is tried again until it works. */
function retryFailedCatchUp(groupId: string): () => void {
  const key = conversationReadKey(groupId);
  let retries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopWatching = useAppStore.subscribe((state, previous) => {
    const conversation = state.conversations[groupId];
    const status = conversation?.reconcile.status;
    const reading = state.reads[key]?.status === "loading";
    const wasReading = previous.reads[key]?.status === "loading";
    if (status === previous.conversations[groupId]?.reconcile.status && reading === wasReading) return;
    clearTimeout(timer);
    if (status === "ready") retries = 0;
    if (reading || status !== "error" || !hasLoadedHistory(conversation)) return;
    timer = setTimeout(
      () => {
        retries += 1;
        catchUpChat(groupId);
      },
      Math.min(FIRST_RETRY_MS * 2 ** retries, MAX_RETRY_MS),
    );
  });
  return () => {
    clearTimeout(timer);
    stopWatching();
  };
}

export function subscribeChat(groupId: string): () => void {
  const release = holdChat(groupId, true);
  const stopRetrying = retryFailedCatchUp(groupId);
  catchUpChat(groupId);

  const session = currentSession();
  const handleVisibility = () => {
    if (document.visibilityState === "visible" && session.isCurrent()) {
      catchUpChat(groupId);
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
    stopRetrying();
    release();
  };
}

export function watchConversationList(groupIds: readonly string[]): () => void {
  const releases = groupIds.map((groupId) => holdChat(groupId, false));
  conversationListWatchers += 1;
  void loadAllGroups().catch(() => undefined);

  const session = currentSession();
  const handleVisibility = () => {
    if (document.visibilityState === "visible" && session.isCurrent()) {
      void loadAllGroups().catch(() => undefined);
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
