"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { getRoomJoinAccount, joinRoom } from "@/rooms/application/join-room";
import { loadRoom } from "@/rooms/application/load-room";
import { captureRoomLink, getRoomJoinToken } from "@/rooms/application/room-invite";
import { readRoomFragment } from "@/rooms/domain/room-link";
import { getRoomMemberToken } from "@/rooms/infrastructure/room-credentials";
import type { RoomJoinIdentity } from "@/rooms/ui/join/room-join";
import { currentSession } from "@/shared/backend/session";
import { RequestError, requestErrorMessage, type RequestErrorCode } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import type { RoomEntry } from "./use-room-entry";

const LOADING: RoomJoinIdentity = { status: "loading" };

export type RoomRefusal = Extract<
  RequestErrorCode,
  "invalid_token" | "room_not_found" | "room_closed" | "room_cancelled" | "member_excluded"
>;

function refusalOf(error: unknown): RoomRefusal | null {
  if (!(error instanceof RequestError)) return null;
  switch (error.code) {
    case "invalid_token":
    case "room_not_found":
    case "room_closed":
    case "room_cancelled":
    case "member_excluded":
      return error.code;
    default:
      return null;
  }
}

/** Someone opened an invite: who are they, and let them in. */
export function useRoomJoining(
  roomId: string,
  { accountId, fragmentReady, inviteToken, retryLoad, setInviteToken, setPageError, view }: RoomEntry,
) {
  const accountName = useAppStore((state) => state.me?.name ?? null);
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{ key: string; identity: RoomJoinIdentity } | null>(null);
  const [joinPending, setJoinPending] = useState(false);
  const [refusal, setRefusal] = useState<RoomRefusal | null>(null);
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

  const openNewLink = useEffectEvent(() => {
    const { hash, pathname, search } = window.location;
    if (readRoomFragment(roomId, hash) === null) return;
    if (view?.role === "host") {
      window.history.replaceState(window.history.state, "", pathname + search);
      return;
    }
    try {
      const invite = captureRoomLink(roomId);
      if (view) {
        void loadRoom(roomId).catch(() => undefined);
        return;
      }
      setRefusal(null);
      setPageError(null);
      const seated = getRoomMemberToken(roomId) !== null || getRoomJoinToken(roomId) !== null;
      if (seated) retryLoad();
      if (!seated || inviteToken !== null) setInviteToken(invite);
    } catch (error) {
      setPageError(requestErrorMessage(error));
    }
  });
  useEffect(() => {
    if (joinPending) return;
    const readAddress = () => openNewLink();
    readAddress();
    window.addEventListener("hashchange", readAddress);
    return () => window.removeEventListener("hashchange", readAddress);
  }, [joinPending]);

  async function join(displayName: string) {
    if (!inviteToken || joinPending) return;
    setJoinPending(true);
    setPageError(null);
    try {
      await joinRoom({ roomId, joinToken: inviteToken, displayName });
      setInviteToken(null);
    } catch (error) {
      setRefusal(refusalOf(error));
      setPageError(requestErrorMessage(error));
    } finally {
      setJoinPending(false);
    }
  }

  return {
    identity: read?.key === key ? read.identity : LOADING,
    retryIdentity: () => setAttempt((current) => current + 1),
    joinPending,
    /** Why this invite can never be answered. */
    refusal,
    join,
  };
}
