"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { enterExpenseRoom } from "@/expenses/application/enter-expense-room";
import type { RoomExpenseMetadata } from "@/ledger/domain/expense-record";
import { useMe } from "@/people/ui/use-me";
import { requestErrorMessage } from "@/shared/kernel/request-error";

export function useOpenExpenseRoom({ groupId, menuOpen }: { groupId: string; menuOpen: boolean }) {
  const router = useRouter();
  const me = useMe();
  const [opening, setOpening] = useState(false);
  const stillWantedRef = useRef(false);

  useEffect(() => {
    stillWantedRef.current = menuOpen;
    return () => {
      stillWantedRef.current = false;
    };
  }, [menuOpen]);

  async function openRoom(room: RoomExpenseMetadata) {
    const path = `/room/${room.id}`;
    if (room.hostUserId === me?.id) {
      router.push(path);
      return;
    }
    setOpening(true);
    try {
      await enterExpenseRoom.call({ groupId, roomId: room.id });
      if (stillWantedRef.current) {
        router.push(path);
        return;
      }
    } catch (error) {
      if (stillWantedRef.current) toast.error(requestErrorMessage(error));
    }
    setOpening(false);
  }

  return { opening, openRoom };
}
