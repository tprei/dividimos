import { getSupabase } from "@/shared/backend/rpc";
import type { RealtimeChannel } from "@supabase/supabase-js";

export function userTopic(userId: string): RealtimeChannel {
  return getSupabase().channel(`user:${userId}`, { config: { private: true } });
}

const pendingLeaves = new Set<Promise<unknown>>();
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
  while (getSupabase().realtime.isDisconnecting()) {
    const { promise, resolve } = Promise.withResolvers<void>();
    setTimeout(resolve, 10);
    await promise;
  }
}

export function leaveChannel(channel: RealtimeChannel): Promise<unknown> {
  const left: Promise<unknown> = getSupabase()
    .removeChannel(channel)
    .then(waitForSocketClose)
    .finally(() => {
      pendingLeaves.delete(left);
      for (const listener of channelLeftListeners) listener(channel);
    });
  pendingLeaves.add(left);
  return left;
}

export function pendingLeavesSettled(): Promise<unknown> | null {
  return pendingLeaves.size > 0 ? Promise.allSettled(pendingLeaves) : null;
}
