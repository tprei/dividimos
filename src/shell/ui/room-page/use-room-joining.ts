"use client";

import { useEffect, useState } from "react";
import { getRoomJoinAccount, joinRoom } from "@/rooms/application/join-room";
import type { RoomJoinIdentity } from "@/rooms/ui/join/room-join";
import { currentSession } from "@/shared/backend/session";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import type { RoomEntry } from "./use-room-entry";

const LOADING: RoomJoinIdentity = { status: "loading" };

/** Someone opened an invite: who are they, and let them in. */
export function useRoomJoining(
  roomId: string,
  { accountId, fragmentReady, inviteToken, setInviteToken, setPageError, view }: RoomEntry,
) {
  const accountName = useAppStore((state) => state.me?.name ?? null);
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ key: string; identity: RoomJoinIdentity } | null>(null);
  const [joinPending, setJoinPending] = useState(false);
  const key = JSON.stringify([accountId, accountName, attempt]);
  const waiting = fragmentReady && inviteToken !== null && view === null;

  useEffect(() => {
    if (!waiting) return;
    let disposed = false;
    const session = currentSession();
    const show = (identity: RoomJoinIdentity) => {
      if (!disposed && session.isCurrent()) setRead({ key, identity });
    };
    getRoomJoinAccount()
      .then((account) => {
        if (!account) show({ status: "guest" });
        else show({ status: "account", name: accountId === account.id ? accountName : null });
      })
      .catch((error: unknown) => show({ status: "error", message: requestErrorMessage(error) }));
    return () => {
      disposed = true;
    };
  }, [accountId, accountName, key, roomId, waiting]);

  async function join(displayName: string) {
    if (!inviteToken || joinPending) return;
    setJoinPending(true);
    setPageError(null);
    try {
      await joinRoom({ roomId, joinToken: inviteToken, displayName });
      setInviteToken(null);
    } catch (error) {
      setPageError(requestErrorMessage(error));
    } finally {
      setJoinPending(false);
    }
  }

  return {
    identity: read?.key === key ? read.identity : LOADING,
    retryIdentity: () => setAttempt((current) => current + 1),
    joinPending,
    join,
  };
}
