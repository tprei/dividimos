import type { RealtimeChannel } from "@supabase/supabase-js";
import { z } from "zod/mini";
import { SealedRoomSummarySchema } from "@/rooms/infrastructure/sealed-room-wire";
import { WireString } from "@/shared/kernel/wire";
import type { AssignmentRoomSummary } from "@/rooms/domain/room";
import { useAppStore } from "@/store/app-store";
import type { GroupSnapshot } from "@/groups/domain/group";
import { catchUpBootstrap } from "./start-up";
import { handleBlocksChanged } from "./block-person";
import { getSupabase } from "@/shared/backend/rpc";
import { getAuthGeneration, onAuthGenerationChange } from "@/shared/backend/session";
import { logSyncFailure } from "@/shared/kernel/request-error";
import { refreshGroup } from "@/groups/application/refresh-group";
import { refreshMyOpenAssignmentRooms } from "@/rooms/application/load-rooms";
import { refreshLockedLedgers } from "@/conversations/application/refresh-locked-groups";
import { openListedRoomSummary } from "@/rooms/application/open-room-summary";
import { leaveChannel, onChannelLeft, pendingLeavesSettled, userTopic } from "@/shared/backend/realtime-channels";
import {
  catchUpWatchedChats,
  handleUserChatBroadcast,
  type UserChatTopic,
} from "@/conversations/application/live-chat";
import { type ApprovalHint, bindDeviceApproval } from "@/keys/application/watch-device-approvals";

const LedgerBroadcastSchema = z.object({
  group_id: WireString,
  ledger_version: z.number(),
  event_id: z.number(),
});

type LedgerBroadcastPayload = z.output<typeof LedgerBroadcastSchema>;

function parseLedgerPayload(raw: unknown): LedgerBroadcastPayload | null {
  const parsed = LedgerBroadcastSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

const MembershipBroadcastSchema = z.object({ group_id: WireString });

type MembershipBroadcastPayload = z.output<typeof MembershipBroadcastSchema>;

export function parseMembershipPayload(
  raw: unknown,
): MembershipBroadcastPayload | null {
  const parsed = MembershipBroadcastSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function shouldRefreshGroup(
  snapshot: GroupSnapshot | undefined,
  payload: unknown,
): boolean {
  const parsed = parseLedgerPayload(payload);
  if (!parsed) return false;
  if (!snapshot) return true;
  return (
    parsed.ledger_version > snapshot.group.ledgerVersion ||
    parsed.event_id > snapshot.lastEventId
  );
}

function handleLedgerBroadcast(groupId: string, payload: unknown): void {
  const snapshot = useAppStore.getState().groups[groupId];
  if (shouldRefreshGroup(snapshot, payload)) {
    void refreshGroup(groupId).catch(() => {});
  }
}

const AssignmentRoomBroadcastSchema = z.strictObject({
  room: SealedRoomSummarySchema,
  id: z.optional(z.unknown()),
});

export async function parseAssignmentRoomBroadcast(raw: unknown): Promise<AssignmentRoomSummary | null> {
  const parsed = AssignmentRoomBroadcastSchema.safeParse(raw);
  return parsed.success ? openListedRoomSummary(parsed.data.room) : null;
}

async function handleUserRoomBroadcast(payload: unknown, authGeneration: number): Promise<void> {
  if (getAuthGeneration() !== authGeneration) return;
  const room = await parseAssignmentRoomBroadcast(payload);
  if (room === null || getAuthGeneration() !== authGeneration) return;
  // New-target rooms carry no group id, so there is no group to check.
  if (room.groupId !== null && !useAppStore.getState().groups[room.groupId]) return;
  useAppStore.getState().applyAssignmentRoomSummaries([room]);
}

let userTopicSubscribed = false;

function onUserTopicJoined(): void {
  userTopicSubscribed = true;
  catchUpWatchedChats();
  void refreshMyOpenAssignmentRooms();
}

function catchUpMemberships(): void {
  void catchUpBootstrap().catch(() => {});
}

function refreshLockedInBackground(origin: string): void {
  void refreshLockedLedgers().catch((error: unknown) =>
    logSyncFailure(`[${origin}] a locked ledger refresh failed:`, error),
  );
}

function handleMembershipBroadcast(payload: unknown): void {
  if (!parseMembershipPayload(payload)) return;
  catchUpMemberships();
}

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

interface JoinPass {
  generation: number;
  pending: Set<symbol>;
  tokensByGroup: Map<string, symbol>;
  joinedGroupIds: Set<string>;
  joinedUser: boolean;
}

export function startRealtime(onApprovalHint?: ApprovalHint): () => void {
  const channels = new Map<string, RealtimeChannel>();
  let userChannel: RealtimeChannel | null = null;
  let userChannelUserId: string | null = null;
  let passes: JoinPass[] = [];
  let stopped = false;

  function settlePass(
    pass: JoinPass,
    token: symbol,
    subscribed: boolean,
    groupId: string | null,
  ): void {
    if (stopped || !pass.pending.delete(token)) return;
    if (subscribed) {
      if (groupId === null) pass.joinedUser = true;
      else pass.joinedGroupIds.add(groupId);
    }
    if (pass.pending.size > 0) return;
    passes = passes.filter((candidate) => candidate !== pass);
    if (getAuthGeneration() !== pass.generation) return;
    if (pass.joinedUser || pass.joinedGroupIds.size > 1) {
      catchUpMemberships();
      return;
    }
    const [only] = pass.joinedGroupIds;
    if (only !== undefined) void refreshGroup(only).catch(() => {});
  }

  function dropGroupFromPasses(groupId: string): void {
    for (const pass of passes) {
      const token = pass.tokensByGroup.get(groupId);
      if (token === undefined) continue;
      pass.tokensByGroup.delete(groupId);
      pass.joinedGroupIds.delete(groupId);
      settlePass(pass, token, false, null);
    }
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
    passes = passes.filter((candidate) => candidate.generation === getAuthGeneration());
    const desiredIds = new Set(useAppStore.getState().groupOrder);

    for (const [id, ch] of channels) {
      if (!desiredIds.has(id)) {
        dropGroupFromPasses(id);
        void leaveChannel(ch);
        channels.delete(id);
      }
    }

    // One catch-up per pass. Every channel created here reports a first status
    // (SUBSCRIBED, CHANNEL_ERROR, TIMED_OUT, or CLOSED when removed), so a slow
    // channel delays only its own pass.
    const pass: JoinPass = {
      generation: getAuthGeneration(),
      pending: new Set(),
      tokensByGroup: new Map(),
      joinedGroupIds: new Set(),
      joinedUser: false,
    };

    for (const id of desiredIds) {
      if (channels.has(id)) continue;
      const token = Symbol();
      pass.pending.add(token);
      pass.tokensByGroup.set(id, token);
      const authGeneration = pass.generation;
      const handleRecovery = onRecovery(() => {
        void refreshGroup(id).catch(() => {});
      });
      const ch = getSupabase()
        .channel(`group:${id}`, { config: { private: true } })
        .on("broadcast", { event: "ledger" }, ({ payload }) => {
          handleLedgerBroadcast(id, payload);
        })
        .on("broadcast", { event: "chat_activity" }, () => {
          // Wakes conversation previews and unread badges through the one
          // coalesced group refresh; never a per-event query burst.
          void refreshGroup(id).catch(() => {});
        })
        .on("broadcast", { event: "keyring" }, () => {
          if (getAuthGeneration() === authGeneration) refreshLockedInBackground("keyring");
        })
        .subscribe((status) => {
          if (getAuthGeneration() !== authGeneration) return;
          handleRecovery(status);
          settlePass(pass, token, status === "SUBSCRIBED", id);
        });
      channels.set(id, ch);
    }

    const meId = useAppStore.getState().me?.id ?? null;
    if (meId !== userChannelUserId) {
      if (userChannel) {
        void leaveChannel(userChannel);
        userChannel = null;
      }
      userChannelUserId = meId;
      userTopicSubscribed = false;
      if (meId) {
        const token = Symbol();
        pass.pending.add(token);
        const authGeneration = pass.generation;
        const handleRecovery = onRecovery(catchUpMemberships);
        const hint: ApprovalHint = (id) => {
          if (stopped || userChannelUserId !== meId || getAuthGeneration() !== authGeneration) return;
          onApprovalHint?.(id);
          if (id !== null) refreshLockedInBackground("device-approval");
        };
        const channel = userTopic(meId);
        const chatTopic: UserChatTopic = {
          viewerId: meId,
          isCurrent: () => !stopped && userChannel === channel && getAuthGeneration() === authGeneration,
        };
        userChannel = bindDeviceApproval(channel, hint)
          .on("broadcast", { event: "membership" }, ({ payload }) => {
            handleMembershipBroadcast(payload);
          })
          .on("broadcast", { event: "sealed_message" }, ({ payload }) =>
            handleUserChatBroadcast(payload, chatTopic).catch((error: unknown) =>
              logSyncFailure("[chat] a sealed chat broadcast could not be applied:", error),
            ),
          )
          .on("broadcast", { event: "assignment_room" }, ({ payload }) =>
            handleUserRoomBroadcast(payload, authGeneration).catch((error: unknown) =>
              logSyncFailure("[assignment-room] a broadcast could not be applied:", error),
            ),
          )
          .on("broadcast", { event: "blocks_changed" }, () => {
            handleBlocksChanged();
          })
          .on("broadcast", { event: "keyring" }, () => {
            if (getAuthGeneration() === authGeneration) refreshLockedInBackground("keyring");
          })
          .subscribe((status) => {
            if (getAuthGeneration() !== authGeneration) return;
            if (status === "SUBSCRIBED") {
              if (!userTopicSubscribed) {
                onUserTopicJoined();
                hint(null);
              }
            } else {
              userTopicSubscribed = false;
            }
            handleRecovery(status);
            settlePass(pass, token, status === "SUBSCRIBED", null);
          });
      }
    }

    if (pass.pending.size > 0) passes.push(pass);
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
    passes = [];
    userTopicSubscribed = false;
    const removals = [...(userChannel ? [userChannel] : []), ...channels.values()].map(
      (channel) => leaveChannel(channel),
    );
    userChannel = null;
    userChannelUserId = null;
    channels.clear();
    return Promise.allSettled(removals);
  }

  // Handlers capture the generation they were bound under, so a generation
  // change rebinds every topic. The topic is opened again only after the old
  // channel left: reopening it earlier would hand back the leaving channel.
  const stopRebinding = onAuthGenerationChange(() => {
    void closeChannels().then(() => {
      if (!stopped) syncChannels();
    });
  });

  const stopWatchingLeaves = onChannelLeft((left) => {
    if (stopped || left !== userChannel) return;
    userChannel = null;
    userChannelUserId = null;
    userTopicSubscribed = false;
    syncChannels();
  });

  syncChannels();

  return () => {
    stopped = true;
    stopRebinding();
    stopWatchingLeaves();
    unsubscribe();
    void closeChannels();
  };
}

