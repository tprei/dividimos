import type { RealtimeChannel } from "@supabase/supabase-js";
import { requestGroupKeys } from "@/keys/application/load-group-keys";
import { leaveChannel, leaveIfClosed, onChannelLeft, pendingLeavesSettled } from "@/shared/backend/realtime-channels";
import { getSupabase } from "@/shared/backend/rpc";
import { currentSession } from "@/shared/backend/session";

export function watchGroupKey(groupId: string): () => void {
  const session = currentSession();
  let stopped = false;
  let channel: RealtimeChannel | null = null;
  const request = (): void => {
    if (!stopped && session.isCurrent()) void requestGroupKeys();
  };
  const open = (): void => {
    if (stopped || channel !== null || !session.isCurrent()) return;
    const leaving = pendingLeavesSettled();
    if (leaving !== null) {
      void leaving.then(open);
      return;
    }
    const opened = getSupabase().channel(`group:${groupId}`, { config: { private: true } });
    channel = opened;
    opened.on("broadcast", { event: "keyring" }, request).subscribe((status) => {
      if (status === "SUBSCRIBED") request();
      leaveIfClosed(opened, status);
    });
  };
  const stopWatchingLeaves = onChannelLeft((left) => {
    if (left !== channel) return;
    channel = null;
    open();
  });
  open();
  return () => {
    stopped = true;
    stopWatchingLeaves();
    if (channel) void leaveChannel(channel);
  };
}
