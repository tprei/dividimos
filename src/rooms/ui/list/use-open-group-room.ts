"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { enterGroupAssignmentRoom } from "@/rooms/application/room-actions";
import { ledgerErrorMessage } from "@/shared/kernel/request-error";

export interface OpenableGroupRoom {
  id: string;
  groupId: string | null;
  host: { id: string };
}

export interface OpenGroupRoom {
  pendingRoomId: string | null;
  openRoom: (room: OpenableGroupRoom) => Promise<void>;
}

export function useOpenGroupRoom(viewerId: string | null): OpenGroupRoom {
  const router = useRouter();
  const [pendingRoomId, setPendingRoomId] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const openRoom = useCallback(
    async (room: OpenableGroupRoom) => {
      if (pendingRoomId !== null) return;
      // group-less rooms have no group entry; the room page owns access.
      if (room.host.id === viewerId || room.groupId === null) {
        router.push(`/room/${room.id}`);
        return;
      }
      setPendingRoomId(room.id);
      try {
        await enterGroupAssignmentRoom({ groupId: room.groupId, roomId: room.id });
        if (!mountedRef.current) return;
        router.push(`/room/${room.id}`);
      } catch (error) {
        toast.error(ledgerErrorMessage(error));
        setPendingRoomId(null);
      }
    },
    [viewerId, pendingRoomId, router],
  );

  return { pendingRoomId, openRoom };
}
