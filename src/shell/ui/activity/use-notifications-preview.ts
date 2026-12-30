"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import type { GroupSnapshot } from "@/groups/domain/group";
import type { DeviceApprovalRow } from "@/keys/infrastructure/device-approval-rpc";
import { selectMissedEventId, selectVisibleActivityEvents } from "@/shell/application/activity-rows";
import { loadActivity } from "@/shell/application/load-activity";
import { IDLE_READ } from "@/shared/kernel/read-state";
import { useAppStore } from "@/store/app-store";
import { ACTIVITY_READ_KEY } from "@/store/read-keys";

/** A bell preview is a glance, not the activity page. */
const PREVIEW_LIMIT = 5;

type NotificationsPreviewInput = {
  open: boolean;
  invitations: GroupSnapshot[];
  approvals: DeviceApprovalRow[];
  meId: string;
};

// Only the snapshots the caller names: a refresh of any other group must not
// re-render the sheet. useShallow keeps the record stable while every
// referenced snapshot is unchanged.
function useGroupSnapshots(groupIds: string[]): Record<string, GroupSnapshot> {
  return useAppStore(
    useShallow((s) => {
      const referenced: Record<string, GroupSnapshot> = {};
      for (const groupId of groupIds) {
        const snapshot = s.groups[groupId];
        if (snapshot !== undefined) referenced[groupId] = snapshot;
      }
      return referenced;
    }),
  );
}

/** Approvals first, then invitations and activity, five rows in all. */
export function useNotificationsPreview({ open, invitations, approvals, meId }: NotificationsPreviewInput) {
  const events = useAppStore(selectVisibleActivityEvents);
  const read = useAppStore((s) => s.reads[ACTIVITY_READ_KEY] ?? IDLE_READ);
  const readIds = useAppStore(useShallow((s) => s.activity.readIds));
  const dismissedIds = useAppStore(useShallow((s) => s.activity.dismissedIds));
  const viewedAt = useAppStore(useShallow((s) => s.activityViewedAt[meId]));
  const markEventRead = useAppStore(useShallow((s) => s.markEventRead));
  const dismissEvent = useAppStore(useShallow((s) => s.dismissEvent));
  const missedEventId = useAppStore(selectMissedEventId);

  // Mark-as-read on its own isn't useful in a glance, so a discard also
  // clears the event from the unread count.
  const discard = useCallback(
    (eventId: number) => {
      markEventRead(eventId);
      dismissEvent(eventId);
    },
    [markEventRead, dismissEvent],
  );

  useEffect(() => {
    if (!open) return;
    // Reopening a populated preview must not hit the network again unless a
    // group has news the last read missed. The status comes from the store, so
    // a failed read does not run this again.
    if (missedEventId === null && useAppStore.getState().reads[ACTIVITY_READ_KEY] !== undefined) return;
    void loadActivity().catch(() => {
      // The store carries the failure; the retry control renders it.
    });
  }, [open, missedEventId]);

  const [retrying, setRetrying] = useState(false);
  const retry = useCallback(() => {
    setRetrying(true);
    void loadActivity()
      .catch(() => {
        // Same as above: the error lives in the store.
      })
      .finally(() => setRetrying(false));
  }, []);

  // Descartar todas covers everything loaded, not just the ≤5 preview rows:
  // capping the discard would strand the rest and require a second tap.
  const discardableEvents = useMemo(
    () => events.filter((event) => !dismissedIds.includes(event.id)),
    [events, dismissedIds],
  );
  // Dismissed rows leave before the cap, so the next row fills the slot.
  const previewApprovals = approvals.slice(0, PREVIEW_LIMIT);
  const previewInvitations = invitations.slice(0, PREVIEW_LIMIT - previewApprovals.length);
  const remainingRows = PREVIEW_LIMIT - previewApprovals.length - previewInvitations.length;
  const previewEvents = useMemo(() => discardableEvents.slice(0, remainingRows), [discardableEvents, remainingRows]);
  const previewGroupIds = useMemo(
    () => Array.from(new Set(previewEvents.map((event) => event.groupId))),
    [previewEvents],
  );
  const groups = useGroupSnapshots(previewGroupIds);

  return {
    read,
    retry,
    retrying,
    readIds,
    viewedAt,
    markEventRead,
    discard,
    discardableEvents,
    approvals: previewApprovals,
    invitations: previewInvitations,
    events: previewEvents,
    groups,
    isEmpty: previewApprovals.length === 0 && previewInvitations.length === 0 && previewEvents.length === 0,
  };
}

export type NotificationsPreview = ReturnType<typeof useNotificationsPreview>;
