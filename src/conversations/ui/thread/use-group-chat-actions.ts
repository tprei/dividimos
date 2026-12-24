"use client";

import { useCallback } from "react";
import toast from "react-hot-toast";
import { sendMessage } from "@/conversations/application/send-message";
import { requestErrorMessage } from "@/shared/kernel/request-error";

export function useGroupChatActions(groupId: string) {
  const handleSend = useCallback(
    async (content: string, clientId: string) => {
      await sendMessage(groupId, content, clientId);
    },
    [groupId],
  );
  const handleSendError = useCallback((error: unknown) => {
    toast.error(requestErrorMessage(error));
  }, []);
  return { handleSend, handleSendError };
}
