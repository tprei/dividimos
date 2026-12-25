import { WireString } from "@/shared/kernel/wire";
import {
  leaveChannel,
  leaveIfClosed,
  onChannelLeft,
  pendingLeavesSettled,
  userTopic,
} from "@/shared/backend/realtime-channels";
import type { RealtimeChannel } from "@supabase/supabase-js";
import * as z from "zod/mini";
import { currentSession } from "@/shared/backend/session";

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
  const session = currentSession();
  let stopped = false;
  let joined = false;
  let channel: RealtimeChannel | null = null;
  const hint: ApprovalHint = (id) => {
    if (!stopped && session.isCurrent()) onHint(id);
  };
  const open = (): void => {
    if (stopped || channel !== null || !session.isCurrent()) return;
    const leaving = pendingLeavesSettled();
    if (leaving !== null) {
      void leaving.then(open);
      return;
    }
    const opened = userTopic(userId);
    channel = opened;
    bindDeviceApproval(opened, hint).subscribe((status) => {
      const subscribed = status === "SUBSCRIBED";
      if (subscribed && !joined) hint(null);
      joined = subscribed;
      leaveIfClosed(opened, status);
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
