import type { RealtimeChannel } from "@supabase/supabase-js";
import {
  catchUpWatchedChat,
  catchUpWatchedChats,
  handleUserChatBroadcast,
  type UserChatTopic,
} from "@/conversations/application/live-chat";
import { catchUpGroup } from "@/conversations/application/load-all-groups";
import { loadGroup } from "@/groups/application/load-group";
import { memberOf } from "@/groups/domain/membership";
import { type ApprovalHint, bindDeviceApproval } from "@/keys/application/watch-device-approvals";
import { loadMyOpenRooms } from "@/rooms/application/load-rooms";
import {
  leaveChannel,
  leaveIfClosed,
  onChannelLeft,
  pendingLeavesSettled,
  userTopic,
} from "@/shared/backend/realtime-channels";
import { getSupabase } from "@/shared/backend/rpc";
import { onSessionChange } from "@/shared/backend/session";
import { logSyncFailure } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { handleBlocksChanged } from "./block-person";
import {
  catchUpMemberships,
  handleLedgerBroadcast,
  handleMembershipBroadcast,
  handleRoomBroadcast,
  refreshLockedInBackground,
} from "./live-broadcasts";
import { trackTopicJoins, type JoinPass } from "./topic-joins";

function onRecovery(onRecovered: () => void): (status: string) => void {
  let lost = false;
  return (status) => {
    if (status !== "SUBSCRIBED") {
      lost = true;
      return;
    }
    if (!lost) return;
    lost = false;
    onRecovered();
  };
}

function openGroupTopic(id: string, pass: JoinPass, joins: ReturnType<typeof trackTopicJoins>): RealtimeChannel {
  const { session } = pass;
  const token = joins.expect(pass, id);
  // Wakes conversation previews and unread badges through the one coalesced
  // group refresh, never a query burst per event.
  const reload = () => void loadGroup(id).catch(() => {});
  const handleRecovery = onRecovery(() => {
    void catchUpGroup(id);
    void loadMyOpenRooms();
    catchUpWatchedChat(id);
  });
  const channel = getSupabase().channel(`group:${id}`, { config: { private: true } });
  return channel
    .on("broadcast", { event: "ledger" }, ({ payload }) => handleLedgerBroadcast(id, payload))
    .on("broadcast", { event: "chat_activity" }, reload)
    .on("broadcast", { event: "keyring" }, () => {
      if (session.isCurrent()) refreshLockedInBackground("keyring");
    })
    .subscribe((status) => {
      if (!session.isCurrent()) return;
      handleRecovery(status);
      joins.settle(pass, token, status === "SUBSCRIBED", id);
      leaveIfClosed(channel, status);
    });
}

export function startLiveUpdates(onApprovalHint?: ApprovalHint): () => void {
  const groupChannels = new Map<string, RealtimeChannel>();
  const joins = trackTopicJoins();
  let user: { id: string; channel: RealtimeChannel } | null = null;
  let userTopicSubscribed = false;
  let stopped = false;

  function openUserTopic(meId: string, pass: JoinPass): void {
    const { session } = pass;
    const token = joins.expect(pass, null);
    const handleRecovery = onRecovery(catchUpMemberships);
    const channel = userTopic(meId);
    user = { id: meId, channel };
    const hint: ApprovalHint = (id) => {
      if (stopped || user?.id !== meId || !session.isCurrent()) return;
      onApprovalHint?.(id);
      if (id !== null) refreshLockedInBackground("device-approval");
    };
    const chatTopic: UserChatTopic = {
      viewerId: meId,
      isCurrent: () => !stopped && user?.channel === channel && session.isCurrent(),
    };
    bindDeviceApproval(channel, hint)
      .on("broadcast", { event: "membership" }, ({ payload }) => handleMembershipBroadcast(payload))
      .on("broadcast", { event: "sealed_message" }, ({ payload }) =>
        handleUserChatBroadcast(payload, chatTopic).catch((error: unknown) =>
          logSyncFailure("[chat] a sealed chat broadcast could not be applied:", error),
        ),
      )
      .on("broadcast", { event: "assignment_room" }, ({ payload }) =>
        handleRoomBroadcast(payload, session).catch((error: unknown) =>
          logSyncFailure("[assignment-room] a broadcast could not be applied:", error),
        ),
      )
      .on("broadcast", { event: "blocks_changed" }, () => handleBlocksChanged())
      .on("broadcast", { event: "keyring" }, () => {
        if (session.isCurrent()) refreshLockedInBackground("keyring");
      })
      .subscribe((status) => {
        if (!session.isCurrent()) return;
        const subscribed = status === "SUBSCRIBED";
        if (subscribed && !userTopicSubscribed) {
          catchUpWatchedChats();
          void loadMyOpenRooms();
          hint(null);
        }
        userTopicSubscribed = subscribed;
        handleRecovery(status);
        joins.settle(pass, token, subscribed, null);
        leaveIfClosed(channel, status);
      });
  }

  function syncChannels(): void {
    // realtime-js returns a topic's channel while it is still leaving, and that channel never
    // rejoins: open nothing until every pending leave has settled.
    const leaving = pendingLeavesSettled();
    if (leaving !== null) {
      void leaving.then(() => {
        if (!stopped) syncChannels();
      });
      return;
    }
    const pass = joins.begin();
    const { groupOrder, groups, me } = useAppStore.getState();
    const meId = me?.id ?? null;
    const desiredIds = new Set(groupOrder.filter((id) => memberOf(groups[id]?.members, meId)?.status !== "invited"));
    for (const [id, channel] of groupChannels) {
      if (desiredIds.has(id)) continue;
      joins.dropGroup(id);
      void leaveChannel(channel);
      groupChannels.delete(id);
    }
    for (const id of desiredIds) {
      if (!groupChannels.has(id)) groupChannels.set(id, openGroupTopic(id, pass, joins));
    }

    if (meId !== (user?.id ?? null)) {
      if (user) void leaveChannel(user.channel);
      user = null;
      userTopicSubscribed = false;
      if (meId) openUserTopic(meId, pass);
    }
    joins.commit(pass);
  }

  let lastOrder = useAppStore.getState().groupOrder;
  let lastMeId = useAppStore.getState().me?.id ?? null;
  const unsubscribe = useAppStore.subscribe((state) => {
    const nextMeId = state.me?.id ?? null;
    if (state.groupOrder !== lastOrder || nextMeId !== lastMeId) {
      lastOrder = state.groupOrder;
      lastMeId = nextMeId;
      syncChannels();
    }
  });

  function closeChannels(): Promise<unknown> {
    joins.clear();
    userTopicSubscribed = false;
    const leaves = [...(user ? [user.channel] : []), ...groupChannels.values()].map((channel) => leaveChannel(channel));
    user = null;
    groupChannels.clear();
    return Promise.allSettled(leaves);
  }

  // Handlers belong to the session they were bound under, so a new session
  // rebinds every topic. The topic is opened again only after the old channel
  // left: reopening it earlier would hand back the leaving channel.
  const stopRebinding = onSessionChange(() => {
    void closeChannels().then(() => {
      if (!stopped) syncChannels();
    });
  });

  const stopWatchingLeaves = onChannelLeft((left) => {
    if (stopped) return;
    if (left === user?.channel) {
      user = null;
      userTopicSubscribed = false;
      syncChannels();
      return;
    }
    for (const [id, channel] of groupChannels) {
      if (channel !== left) continue;
      groupChannels.delete(id);
      syncChannels();
      return;
    }
  });

  syncChannels();

  return () => {
    stopped = true;
    joins.stop();
    stopRebinding();
    stopWatchingLeaves();
    unsubscribe();
    void closeChannels();
  };
}
