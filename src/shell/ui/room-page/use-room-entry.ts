"use client";

import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { attachAuthListener } from "@/account/application/sign-in-listener";
import { loadRoom } from "@/rooms/application/load-room";
import { captureRoomLink, getRoomJoinToken } from "@/rooms/application/room-invite";
import { useRoomStore } from "@/rooms/application/room-store";
import { startRoomRealtime } from "@/rooms/application/watch-room";
import { applyItemEdits } from "@/rooms/domain/item-edits";
import { getRoomMemberToken } from "@/rooms/infrastructure/room-credentials";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

const NEEDS_LINK = "Peça um link novo a quem criou a sala.";

/** Reads the invite from the address, opens the room and keeps it live. */
export function useRoomEntry(roomId: string) {
  const accountId = useAppStore((state) => state.me?.id ?? null);
  const entry = useRoomStore((state) => state.rooms[roomId]);
  const serverView = entry?.view ?? null;
  const edits = entry?.edits;
  const view = useMemo(() => (serverView && edits ? applyItemEdits(serverView, edits) : null), [serverView, edits]);
  const [fragmentReady, setFragmentReady] = useState(false);
  const [inviteToken, setInviteToken] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [loadFailure, setLoadFailure] = useState<RequestError | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const inviteFragmentRef = useRef<string | null | undefined>(undefined);
  const inviteRequestRef = useRef<{ roomId: string; requested: boolean } | null>(null);
  const wasGuestRef = useRef(false);

  const readAddress = useEffectEvent(() => {
    const fragmentToken =
      inviteFragmentRef.current === undefined ? captureRoomLink(roomId) : inviteFragmentRef.current;
    inviteFragmentRef.current = fragmentToken;
    try {
      const memberToken = getRoomMemberToken(roomId);
      const hostJoinToken = getRoomJoinToken(roomId);
      if (fragmentToken && memberToken === null && hostJoinToken === null) setInviteToken(fragmentToken);
    } catch (error) {
      setPageError(requestErrorMessage(error));
    }
    const params = new URLSearchParams(window.location.search);
    if (inviteRequestRef.current?.roomId !== roomId) {
      inviteRequestRef.current = { roomId, requested: params.get("invite") === "1" };
    }
    if (inviteRequestRef.current.requested) setInviteOpen(true);
    const hadInviteParam = params.get("invite") !== null;
    params.delete("invite");
    const query = params.toString();
    if (window.location.hash || hadInviteParam) {
      window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
    }
    setFragmentReady(true);
  });
  useEffect(() => {
    readAddress();
  }, [roomId]);

  useEffect(() => {
    void useAppStore.persist.rehydrate();
    return attachAuthListener(
      () => setPageError("Sua sessão mudou. Abra o convite de novo pra continuar."),
      (error) => setPageError(requestErrorMessage(error)),
    );
  }, []);

  const needsToJoin = useEffectEvent((): boolean => {
    try {
      if (inviteToken && getRoomMemberToken(roomId) === null) return true;
      setPageError(null);
      setLoadFailure(null);
      return false;
    } catch (error) {
      setPageError(requestErrorMessage(error));
      return true;
    }
  });
  const returnToInvite = useEffectEvent((): boolean => {
    try {
      const invite = captureRoomLink(roomId);
      setInviteToken(invite);
      return invite !== null;
    } catch (error) {
      setPageError(requestErrorMessage(error));
      return true;
    }
  });
  useEffect(() => {
    if (!fragmentReady || needsToJoin()) return;
    let active = true;
    let stopRealtime: (() => void) | null = null;
    void loadRoom(roomId)
      .then(() => {
        if (active) stopRealtime = startRoomRealtime(roomId);
      })
      .catch((error) => {
        if (!active) return;
        const code = error instanceof RequestError ? error.code : null;
        if (code === "invalid_token" && returnToInvite()) return;
        if (error instanceof RequestError && code === "network") {
          if (useRoomStore.getState().rooms[roomId]?.view) stopRealtime = startRoomRealtime(roomId);
          else setLoadFailure(error);
        } else if (code === "invalid_token" || code === "room_not_found") setPageError(NEEDS_LINK);
        else setPageError(requestErrorMessage(error));
      });
    return () => {
      active = false;
      stopRealtime?.();
    };
  }, [accountId, fragmentReady, inviteToken, loadAttempt, roomId]);

  const followAccess = useEffectEvent(() => {
    if (view) {
      setInviteToken(null);
      if (view.role === "participant") wasGuestRef.current = true;
    } else if (wasGuestRef.current && !returnToInvite()) {
      setPageError((current) => current ?? `Seu acesso foi removido. ${NEEDS_LINK}`);
    }
  });
  useEffect(() => {
    followAccess();
  }, [view]);

  return {
    accountId,
    entry,
    view,
    connected: entry?.connected ?? false,
    fragmentReady,
    inviteToken,
    setInviteToken,
    inviteOpen,
    setInviteOpen,
    pageError,
    setPageError,
    loadFailure,
    retryLoad: () => setLoadAttempt((attempt) => attempt + 1),
  };
}

export type RoomEntry = ReturnType<typeof useRoomEntry>;
