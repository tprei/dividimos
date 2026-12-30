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

const BROADCAST_READ_SPACING_MS = 1_000;

/**
 * The first broadcast reads the room at once. The ones that follow within the
 * spacing share one read when it ends, so a busy table does not download the
 * whole room on every tap.
 */
function spaceBroadcastReads(shownRevision: () => number, read: () => void) {
  let announced = 0;
  // A read that starts after an announcement already includes it.
  let requested = 0;
  let spacing: ReturnType<typeof setTimeout> | null = null;

  const readIfBehind = () => {
    spacing = null;
    if (announced <= Math.max(requested, shownRevision())) return;
    spacing = setTimeout(readIfBehind, BROADCAST_READ_SPACING_MS);
    read();
  };

  return {
    announce: ({ revision }: AssignmentInvalidation) => {
      announced = Math.max(announced, revision);
      if (spacing === null) readIfBehind();
    },
    readStarted: () => {
      requested = announced;
    },
    stop: () => clearTimeout(spacing ?? undefined),
  };
}

const activeSubscriptions = new Set<() => void>();

export function stopAllRoomRealtime(): void {
  for (const stop of [...activeSubscriptions]) stop();
}

function onPageReturn(refresh: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const refreshIfVisible = () => {
    if (document.visibilityState === "visible") refresh();
  };
  document.addEventListener("visibilitychange", refreshIfVisible);
  window.addEventListener("online", refresh);
  return () => {
    document.removeEventListener("visibilitychange", refreshIfVisible);
    window.removeEventListener("online", refresh);
  };
}

export function startRoomRealtime(roomId: string): () => void {
  let disposed = false;
  let live: { topic: string; channel: RealtimeChannel; joined: boolean } | null = null;
  let refreshInFlight: Promise<void> | null = null;
  let refreshPending = false;
  let initialGuestHydration = true;
  let reconnectAttempt = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const setConnected = (connected: boolean) => {
    if (!disposed) useRoomStore.getState().setConnected(roomId, connected);
  };

  const confirmConnected = () => {
    if (disposed || !live?.joined) return;
    setConnected(true);
    reconnectAttempt = 0;
    clearTimeout(reconnectTimer ?? undefined);
    reconnectTimer = null;
  };

  const removeChannel = () => {
    const current = live;
    live = null;
    if (current) void leaveChannel(current.channel);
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
    if (live?.topic === topic) return;
    removeChannel();
    // realtime-js drops a join issued while a socket closes; wait for pending leaves.
    const leaving = pendingLeavesSettled();
    if (leaving !== null) {
      void leaving.then(subscribe);
      return;
    }
    const opened = getSupabase().channel(topic, { config: { private: true } });
    live = { topic, channel: opened, joined: false };
    opened
      .on("broadcast", { event: "assignment" }, ({ payload }) => {
        const parsed = parseInvalidation(payload);
        if (parsed) broadcastReads.announce(parsed);
      })
      .on("broadcast", { event: "access_changed" }, () => {
        if (live) live.joined = false;
        setConnected(false);
        scheduleRefresh();
      })
      .subscribe((status) => {
        if (disposed || live?.channel !== opened) return;
        if (status === "SUBSCRIBED") {
          live.joined = true;
          confirmConnected();
          scheduleRefresh();
          return;
        }
        live.joined = false;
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
      confirmConnected();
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
    broadcastReads.readStarted();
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

  const broadcastReads = spaceBroadcastReads(
    () => useRoomStore.getState().rooms[roomId]?.view?.room.revision ?? 0,
    scheduleRefresh,
  );

  const stopWatchingPage = onPageReturn(scheduleRefresh);
  const stopWatchingLeaves = onChannelLeft((left) => {
    if (left !== live?.channel) return;
    live = null;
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
    broadcastReads.stop();
    stopWatchingLeaves();
    removeChannel();
    useRoomStore.getState().invalidate(roomId);
    stopWatchingPage();
  }

  setConnected(false);
  activeSubscriptions.add(dispose);
  scheduleRefresh();
  return dispose;
}
