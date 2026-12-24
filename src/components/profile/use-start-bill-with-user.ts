"use client";

import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import toast from "react-hot-toast";
import { dmErrorMessage, getOrCreateDm } from "@/conversations/application/start-direct-message";

type StartingAction = "bill" | "conversation";

export function useStartBillWithUser() {
  const router = useRouter();
  const [starting, setStarting] = useState<StartingAction | null>(null);

  const startBill = useCallback(
    async (userId: string) => {
      if (starting !== null) return;
      setStarting("bill");
      try {
        const { groupId } = await getOrCreateDm(userId);
        router.push(`/app/bill/new?dm=${userId}&groupId=${groupId}&type=single_amount`);
      } catch (error) {
        toast.error(dmErrorMessage(error));
        setStarting(null);
      }
    },
    [router, starting],
  );

  const openConversation = useCallback(
    async (userId: string) => {
      if (starting !== null) return;
      setStarting("conversation");
      try {
        await getOrCreateDm(userId);
        router.push(`/app/conversations/${userId}`);
      } catch (error) {
        toast.error(dmErrorMessage(error));
        setStarting(null);
      }
    },
    [router, starting],
  );

  return { startBill, openConversation, starting };
}
