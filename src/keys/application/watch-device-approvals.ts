import { WireString } from "@/shared/kernel/wire";
import { leaveChannel, onChannelLeft, pendingLeavesSettled, userTopic } from "@/shared/backend/realtime-channels";
import { getAuthGeneration } from "@/shared/backend/session";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { z } from "zod/mini";

export type ApprovalHint = (requestId: string | null) => void;

const DeviceApprovalPayloadSchema = z.strictObject({
  request_id: WireString.check(z.regex(/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i)),
  id: z.optional(z.unknown()),
});

export function bindDeviceApproval(channel: RealtimeChannel, onHint: ApprovalHint): RealtimeChannel {
  return channel.on("broadcast", { event: "device_approval" }, ({ payload }) => {
    const parsed = DeviceApprovalPayloadSchema.safeParse(payload);
    if (parsed.success) onHint(parsed.data.request_id);
  });
}

export function subscribeDeviceApproval(userId: string, onHint: ApprovalHint): () => void {
  const auth = getAuthGeneration();
  let stopped = false;
  let joined = false;
  let channel: RealtimeChannel | null = null;
  const hint: ApprovalHint = (id) => {
    if (!stopped && getAuthGeneration() === auth) onHint(id);
  };
  const open = (): void => {
    if (stopped || channel !== null || getAuthGeneration() !== auth) return;
    const leaving = pendingLeavesSettled();
    if (leaving !== null) {
      void leaving.then(open);
      return;
    }
    channel = bindDeviceApproval(userTopic(userId), hint).subscribe((status) => {
      const subscribed = status === "SUBSCRIBED";
      if (subscribed && !joined) hint(null);
      joined = subscribed;
    });
  };
  const stopWatchingLeaves = onChannelLeft((left) => {
    if (left !== channel) return;
    channel = null;
    joined = false;
    open();
  });
  open();
  const onVisible = () => {
    if (document.visibilityState === "visible") hint(null);
  };
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    stopped = true;
    stopWatchingLeaves();
    document.removeEventListener("visibilitychange", onVisible);
    if (channel) void leaveChannel(channel);
  };
}
