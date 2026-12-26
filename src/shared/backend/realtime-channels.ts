import { getSupabase } from "@/shared/backend/rpc";
import type { RealtimeChannel } from "@supabase/supabase-js";

export function userTopic(userId: string): RealtimeChannel {
  return getSupabase().channel(`user:${userId}`, { config: { private: true } });
}

const REOPEN_PAUSE_MS = 1_000;
const pendingLeaves = new Set<Promise<unknown>>();
const leftByApp = new WeakSet<RealtimeChannel>();
// realtime-js hands every caller the same channel object for a topic, so a removal by one
// owner strands the others' bindings: each owner listens here and binds again.
const channelLeftListeners = new Set<(channel: RealtimeChannel) => void>();

export function onChannelLeft(listener: (channel: RealtimeChannel) => void): () => void {
  channelLeftListeners.add(listener);
  return () => {
    channelLeftListeners.delete(listener);
  };
}

// realtime-js ignores connect() while the socket closes, and removing the last channel closes it.
// A join issued in that window is never sent, so a leave completes only once the close has finished.
async function waitForSocketClose(): Promise<void> {
  while (getSupabase().realtime.isDisconnecting()) await pause(10);
}

function pause(durationMs: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, durationMs);
  return promise;
}

export function leaveChannel(channel: RealtimeChannel): Promise<unknown> {
  return leaveThen(channel, waitForSocketClose);
}

function leaveThen(channel: RealtimeChannel, settle: () => Promise<void>): Promise<unknown> {
  leftByApp.add(channel);
  const left: Promise<unknown> = getSupabase()
    .removeChannel(channel)
    .then(settle)
    .finally(() => {
      pendingLeaves.delete(left);
      for (const listener of channelLeftListeners) listener(channel);
    });
  pendingLeaves.add(left);
  return left;
}

export function leaveIfClosed(channel: RealtimeChannel, status: string): void {
  if (status !== "CLOSED") return;
  queueMicrotask(() => {
    if (leftByApp.has(channel)) return;
    void leaveThen(channel, () => pause(REOPEN_PAUSE_MS).then(waitForSocketClose));
  });
}

export function pendingLeavesSettled(): Promise<unknown> | null {
  return pendingLeaves.size > 0 ? Promise.allSettled(pendingLeaves) : null;
}
