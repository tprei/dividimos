import type { RealtimeChannel } from "@supabase/supabase-js";
import * as z from "zod/mini";
import { useRoomStore } from "@/rooms/application/room-store";
import { loadRoom, loadRoomAsMember, clearRoomAccess, getRoomTopic } from "./load-room";
import { resumeRoomEdits } from "./save-item-edits";
import { getRoomMemberToken } from "../infrastructure/room-credentials";
import { getSupabase } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { leaveChannel, leaveIfClosed, onChannelLeft, pendingLeavesSettled } from "@/shared/backend/realtime-channels";

const AssignmentInvalidationSchema = z.object({ revision: z.int().check(z.gte(1)) });

type AssignmentInvalidation = z.output<typeof AssignmentInvalidationSchema>;

function parseInvalidation(raw: unknown): AssignmentInvalidation | null {
  const parsed = AssignmentInvalidationSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const activeSubscriptions = new Set<() => void>();

export function stopAllRoomRealtime(): void {
  for (const stop of [...activeSubscriptions]) stop();
}

export function startRoomRealtime(roomId: string): () => void {
  let disposed = false;
  let channel: RealtimeChannel | null = null;
  let channelTopic: string | null = null;
  let refreshInFlight: Promise<void> | null = null;
  let refreshPending = false;
  let initialGuestHydration = true;
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const setConnected = (connected: boolean) => {
    if (!disposed) useRoomStore.getState().setConnected(roomId, connected);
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
    const topic = getRoomTopic(roomId);
    if (!topic) return;
    if (channel && channelTopic === topic) return;
    removeChannel();
    // realtime-js drops a join issued while a socket closes; wait for pending leaves.
    const leaving = pendingLeavesSettled();
    if (leaving !== null) {
      void leaving.then(subscribe);
      return;
    }
    const opened = getSupabase().channel(topic, { config: { private: true } });
    channelTopic = topic;
    channel = opened;
    opened
      .on("broadcast", { event: "assignment" }, ({ payload }) => {
        const parsed = parseInvalidation(payload);
        const revision =
          useRoomStore.getState().rooms[roomId]?.view?.room.revision ?? 0;
        if (parsed && parsed.revision > revision) scheduleRefresh();
      })
      .on("broadcast", { event: "access_changed" }, () => {
        setConnected(false);
        scheduleRefresh();
      })
      .subscribe((status) => {
        if (disposed || channel !== opened) return;
        if (status === "SUBSCRIBED") {
          setConnected(true);
          reconnectAttempt = 0;
          clearTimeout(reconnectTimer ?? undefined);
          reconnectTimer = null;
          scheduleRefresh();
          return;
        }
        setConnected(false);
        leaveIfClosed(opened, status);
        if (status === "CLOSED") return;
        removeChannel();
        scheduleReconnect();
      });
  };

  const executeRefresh = async () => {
    try {
      if (initialGuestHydration && getRoomMemberToken(roomId) !== null) {
        await loadRoomAsMember(roomId);
        initialGuestHydration = false;
      } else {
        await loadRoom(roomId);
      }
      if (disposed) return;
      subscribe();
      resumeRoomEdits(roomId);
    } catch (error) {
      if (disposed) return;
      setConnected(false);
      if (error instanceof RequestError && error.code === "invalid_token") {
        dispose();
        try {
          clearRoomAccess(roomId);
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
  const stopWatchingLeaves = onChannelLeft((left) => {
    if (left !== channel) return;
    channel = null;
    channelTopic = null;
    scheduleRefresh();
  });

  function dispose(): void {
    if (disposed) return;
    useRoomStore.getState().setConnected(roomId, false);
    activeSubscriptions.delete(dispose);
    disposed = true;
    clearTimeout(reconnectTimer ?? undefined);
    reconnectTimer = null;
    refreshPending = false;
    stopWatchingLeaves();
    removeChannel();
    useRoomStore.getState().invalidate(roomId);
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
