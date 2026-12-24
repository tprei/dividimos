"use client";

import { useCallback, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { useShallow } from "zustand/react/shallow";
import { selectPendingInvitations } from "@/groups/application/group-lists";
import { selectDisplayedArchivedGroupIds } from "@/groups/application/money-read";
import { useKeyStore } from "@/keys/application/keys-store";
import { hasUnreadActivity, newestActivityAt } from "@/shell/domain/unread-activity";
import { useAppStore } from "@/store/app-store";

export function useNotificationsInbox({ knownGood }: { knownGood: boolean }) {
  const pathname = usePathname();
  const me = useAppStore((s) => s.me);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationsAnchor, setNotificationsAnchor] = useState<HTMLElement | null>(null);
  // A preview anchored to a header button must not survive the navigation
  // that unmounts that button.
  const [openedOn, setOpenedOn] = useState(pathname);
  if (openedOn !== pathname) {
    setOpenedOn(pathname);
    setNotificationsOpen(false);
    setNotificationsAnchor(null);
  }
  const invitations = useAppStore(selectPendingInvitations);
  const groups = useAppStore(useShallow((s) => s.groups));
  const displayedArchivedGroupIds = useAppStore(selectDisplayedArchivedGroupIds);
  const activityViewedAt = useAppStore(useShallow((s) => s.activityViewedAt));
  const approvals = useKeyStore((s) => s.deviceApprovalRequests);

  // The badge is derived from authoritative snapshots and this account's own
  // recorded view, so there is no second unread store to fall out of sync.
  const unread = useMemo(() => {
    if (!knownGood || me === null) return false;
    return hasUnreadActivity(newestActivityAt(groups, displayedArchivedGroupIds), activityViewedAt[me.id]);
  }, [knownGood, me, groups, displayedArchivedGroupIds, activityViewedAt]);

  const bellCount = approvals.length + invitations.length;

  const openFromBell = useCallback((anchor: HTMLElement) => {
    setNotificationsAnchor(anchor);
    setNotificationsOpen(true);
  }, []);

  return {
    open: notificationsOpen,
    setOpen: setNotificationsOpen,
    anchor: notificationsAnchor,
    approvals,
    invitations,
    bellCount,
    unread,
    openFromBell,
  };
}
