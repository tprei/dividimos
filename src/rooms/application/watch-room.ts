import type { RealtimeChannel } from "@supabase/supabase-js";
import { z } from "zod/mini";
import { useAssignmentRoomStore } from "@/rooms/application/room-store";
import {
  clearAssignmentRoomAccess,
  getAssignmentRoomMemberToken,
  getAssignmentRoomTopic,
  refreshAssignmentRoom,
  refreshAssignmentRoomMember,
} from "./room-actions";
import { getSupabase } from "@/shared/backend/rpc";
import { LedgerError } from "@/shared/kernel/request-error";
import { leaveChannel, pendingLeavesSettled } from "@/shared/backend/realtime-channels";

const AssignmentInvalidationSchema = z.object({ revision: z.int().check(z.gte(1)) });

type AssignmentInvalidation = z.output<typeof AssignmentInvalidationSchema>;

function parseInvalidation(raw: unknown): AssignmentInvalidation | null {
  const parsed = AssignmentInvalidationSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const activeSubscriptions = new Set<() => void>();

export function stopAllAssignmentRoomRealtime(): void {
  for (const stop of [...activeSubscriptions]) stop();
}

export function startAssignmentRoomRealtime(roomId: string): () => void {
  let disposed = false;
  let channel: RealtimeChannel | null = null;
  let channelTopic: string | null = null;
  let refreshInFlight: Promise<void> | null = null;
  let refreshPending = false;
  let initialGuestHydration = true;
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const setConnected = (connected: boolean) => {
    if (!disposed) useAssignmentRoomStore.getState().setConnected(roomId, connected);
  };

  const removeChannel = () => {
    const current = channel;
    channel = null;
    channelTopic = null;
    if (current) void leaveChannel(current);
  };

  const scheduleReconnect = () => {
    if (disposed || reconnectTimer) return;
    const delay = Math.min(250 * 2 ** reconnectAttempt, 4_000);
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!disposed) scheduleRefresh();
    }, delay);
  };

  const subscribe = () => {
    if (disposed) return;
    const topic = getAssignmentRoomTopic(roomId);
    if (!topic) return;
    if (channel && channelTopic === topic) return;
    removeChannel();
    // realtime-js drops a join issued while a socket closes; wait for pending leaves.
    const leaving = pendingLeavesSettled();
    if (leaving !== null) {
      void leaving.then(subscribe);
      return;
    }
    channelTopic = topic;
    channel = getSupabase()
      .channel(topic, { config: { private: true } })
      .on("broadcast", { event: "assignment" }, ({ payload }) => {
        const parsed = parseInvalidation(payload);
        const revision =
          useAssignmentRoomStore.getState().rooms[roomId]?.view?.room.revision ?? 0;
        if (parsed && parsed.revision > revision) scheduleRefresh();
      })
      .on("broadcast", { event: "access_changed" }, () => {
        setConnected(false);
        scheduleRefresh();
      })
      .subscribe((status) => {
        if (disposed) return;
        if (status === "SUBSCRIBED") {
          setConnected(true);
          reconnectAttempt = 0;
          clearTimeout(reconnectTimer ?? undefined);
          reconnectTimer = null;
          scheduleRefresh();
          return;
        }
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          setConnected(false);
          removeChannel();
          scheduleReconnect();
        }
      });
  };

  const executeRefresh = async () => {
    try {
      if (initialGuestHydration && getAssignmentRoomMemberToken(roomId) !== null) {
        initialGuestHydration = false;
        await refreshAssignmentRoomMember(roomId);
      } else {
        await refreshAssignmentRoom(roomId);
      }
      if (disposed) return;
      subscribe();
    } catch (error) {
      if (disposed) return;
      setConnected(false);
      if (error instanceof LedgerError && error.code === "invalid_token") {
        dispose();
        try {
          clearAssignmentRoomAccess(roomId);
        } catch {
          // Access is removed from memory even when storage cleanup fails.
        }
        return;
      }
      scheduleReconnect();
    }
  };

  const runRefresh = () => {
    const task = executeRefresh()
      .catch(() => undefined)
      .finally(() => {
        if (refreshInFlight !== task) return;
        refreshInFlight = null;
        if (refreshPending && !disposed) {
          refreshPending = false;
          runRefresh();
        }
      });
    refreshInFlight = task;
  };

  const scheduleRefresh = () => {
    if (disposed) return;
    if (!refreshInFlight) {
      runRefresh();
      return;
    }
    refreshPending = true;
  };

  const handleVisibility = () => {
    if (document.visibilityState === "visible") scheduleRefresh();
  };
  const handleOnline = () => scheduleRefresh();

  function dispose(): void {
    if (disposed) return;
    useAssignmentRoomStore.getState().setConnected(roomId, false);
    activeSubscriptions.delete(dispose);
    disposed = true;
    clearTimeout(reconnectTimer ?? undefined);
    reconnectTimer = null;
    refreshPending = false;
    removeChannel();
    useAssignmentRoomStore.getState().invalidate(roomId);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleVisibility);
    }
    if (typeof window !== "undefined") window.removeEventListener("online", handleOnline);
  }

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibility);
  }
  if (typeof window !== "undefined") window.addEventListener("online", handleOnline);
  setConnected(false);
  activeSubscriptions.add(dispose);
  scheduleRefresh();
  return dispose;
}
