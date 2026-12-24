import {
  type ConversationMerge,
  type ConversationState,
  mergeConversation,
} from "@/conversations/domain/conversation-state";
import type { UserProfile } from "@/people/domain/person";

export interface ConversationsState {
  conversations: Record<string, ConversationState>;
}

export const initialConversations: ConversationsState = { conversations: {} };

export function withConversation(
  state: ConversationsState,
  groupId: string,
  merge: ConversationMerge,
  viewer: { id: string | null; blockedUsers: readonly UserProfile[] },
): Partial<ConversationsState> {
  const merged = mergeConversation(state.conversations[groupId], merge, viewer.id);
  return {
    conversations: {
      ...state.conversations,
      [groupId]: withoutSenders(merged, viewer.blockedUsers),
    },
  };
}

/** Unblocking someone clears the loaded windows, so the messages that were hidden page back in. */
export function conversationsAfterBlocks(
  state: ConversationsState,
  previous: readonly UserProfile[],
  blocked: readonly UserProfile[],
): Partial<ConversationsState> {
  const blockedIds = new Set(blocked.map((user) => user.id));
  const unblocked = previous.some((user) => !blockedIds.has(user.id));
  return {
    conversations: Object.fromEntries(
      Object.entries(state.conversations).map(([id, conversation]) => [
        id,
        unblocked ? withoutLoadedMessages(conversation) : withoutSenders(conversation, blocked),
      ]),
    ),
  };
}

export function withReconcileStatus(
  state: ConversationsState,
  groupId: string,
  status: ConversationState["reconcile"]["status"],
): Partial<ConversationsState> {
  const conversation = state.conversations[groupId];
  if (conversation === undefined) return {};
  return {
    conversations: {
      ...state.conversations,
      [groupId]: { ...conversation, reconcile: { ...conversation.reconcile, status } },
    },
  };
}

export function conversationsWithoutGroup(state: ConversationsState, groupId: string): ConversationsState {
  const conversations = { ...state.conversations };
  delete conversations[groupId];
  return { conversations };
}

function withoutSenders(conversation: ConversationState, blocked: readonly UserProfile[]): ConversationState {
  const blockedIds = new Set(blocked.map((user) => user.id));
  return {
    ...conversation,
    messages: conversation.messages.filter((message) => !blockedIds.has(message.senderId)),
  };
}

function withoutLoadedMessages(conversation: ConversationState): ConversationState {
  return {
    ...conversation,
    messages: [],
    messageCursor: null,
    messagesComplete: false,
    reconcile: { ...conversation.reconcile, readableThroughMessageId: null },
  };
}
