"use client";

import { useCallback, useState } from "react";
import toast from "react-hot-toast";
import { catchUpChat } from "@/conversations/application/catch-up-chat";
import { loadConversation } from "@/conversations/application/load-conversation";
import { hasLoadedHistory, isHistoryPending } from "@/conversations/domain/chat-history";
import { useRetryableRead } from "@/conversations/ui/thread/use-retryable-read";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { conversationReadKey } from "@/store/read-keys";

/** The messages and events of a chat, and whether they are loading, failed or still being paged. */
export function useChatHistory(groupId: string) {
  const conversation = useAppStore((state) => state.conversations[groupId]);
  const read = useAppStore((state) => state.reads[conversationReadKey(groupId)] ?? IDLE_READ);
  const { errorCode, retrying, beginRetry } = useRetryableRead(read);
  const [olderPending, setOlderPending] = useState(false);

  const loadOlder = useCallback(() => {
    const conv = useAppStore.getState().conversations[groupId];
    if (conv === undefined) return;
    // Each stream is paged by its own strict (created_at, id) boundary.
    if (conv.messageCursor === null && conv.eventCursor === null) return;
    setOlderPending(true);
    loadConversation(groupId, {
      messageBefore: conv.messageCursor,
      eventBefore: conv.eventCursor,
    })
      .catch((error) => toast.error(requestErrorMessage(error)))
      .finally(() => setOlderPending(false));
  }, [groupId]);

  return {
    conversation,
    empty: (conversation?.messages.length ?? 0) === 0 && (conversation?.events.length ?? 0) === 0,
    errorCode: hasLoadedHistory(conversation) ? null : errorCode,
    loading: isHistoryPending(conversation, read) || olderPending,
    retrying,
    retry: () => {
      beginRetry();
      catchUpChat(groupId);
    },
    loadOlder,
  };
}

export type ChatHistory = ReturnType<typeof useChatHistory>;
