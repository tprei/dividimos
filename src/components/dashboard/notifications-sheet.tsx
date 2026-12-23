"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Smartphone } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { NotificationRow } from "./notification-row";
import { GroupKeyringActions } from "@/components/keys/group-keyring-actions";
import { timeAgo } from "@/components/keys/relative-time";
import { UserAvatar } from "@/components/shared/user-avatar";
import { useInvitationActions } from "@/hooks/use-invitation-actions";
import { groupNameOf, selectVisibleActivityEvents } from "@/stores/app-selectors";
import { Button, buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle } from "@/components/ui/popover";
import { haptics } from "@/hooks/use-haptics";
import { easeOut } from "@/lib/animations";
import { displayNames } from "@/lib/people";
import { isEventUnread } from "@/lib/activity-badge";
import { formatRelativeDate } from "@/lib/datetime";
import { describeEvent } from "@/lib/ledger/event-copy";
import { getGroupName, makeNameOf } from "@/lib/ledger/group-names";
import { loadActivity } from "@/lib/sync/refresh";
import type { DeviceApprovalRow } from "@/lib/sync/device-approval";
import { useAppStore } from "@/stores/app-store";
import { bellReshareCards, useKeyStore } from "@/stores/key-store";
import type { GroupEvent, GroupSnapshot } from "@/types/ledger";

/** A bell preview is a glance, not the activity page. */
const PREVIEW_LIMIT = 5;

export interface NotificationsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  invitations: GroupSnapshot[];
  approvals: DeviceApprovalRow[];
  onOpenApproval: (row: DeviceApprovalRow) => void;
  meId: string;
  anchor: HTMLElement | null;
}

function InvitationRow({
  snapshot,
  meId,
  busy,
  onAccept,
  onDecline,
}: {
  snapshot: GroupSnapshot;
  meId: string;
  busy: boolean;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const inviter = snapshot.members.find((member) => member.user.id !== meId);
  const name = groupNameOf(snapshot, meId);

  return (
    <li className="flex items-center gap-2.5 rounded-xl bg-muted/40 p-2">
      <UserAvatar
        id={inviter?.user.id ?? snapshot.group.id}
        name={inviter?.user.name ?? snapshot.group.name}
        avatarUrl={inviter?.user.avatarUrl}
        size="sm"
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold" title={name}>{name}</p>
        <p className="text-xs text-muted-foreground">
          {snapshot.group.kind === "dm" ? "quer conversar com você" : "Convite pendente"}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          size="sm"
          variant="ghost"
          className="rounded-full px-2.5 text-xs text-muted-foreground"
          disabled={busy}
          onClick={onDecline}
        >
          Recusar
        </Button>
        <Button size="sm" className="rounded-full px-3 text-xs" disabled={busy} onClick={onAccept}>
          Aceitar
        </Button>
      </div>
    </li>
  );
}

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

export function NotificationsSheet({
  open,
  onOpenChange,
  invitations,
  approvals,
  onOpenApproval,
  meId,
  anchor,
}: NotificationsSheetProps) {
  const { accept, decline, pendingGroupId, declineDialog } = useInvitationActions();
  const events = useAppStore(selectVisibleActivityEvents);
  const read = useAppStore(useShallow((s) => s.activity.read));
  const readIds = useAppStore(useShallow((s) => s.activity.readIds));
  const dismissedIds = useAppStore(useShallow((s) => s.activity.dismissedIds));
  const viewedAt = useAppStore(useShallow((s) => s.activityViewedAt[meId]));
  const markEventRead = useAppStore(useShallow((s) => s.markEventRead));
  const dismissEvent = useAppStore(useShallow((s) => s.dismissEvent));
  const reducedMotion = useReducedMotion();
  const pendingReshares = useKeyStore((s) => s.pendingReshares);
  const reshareActions = useKeyStore((s) => s.reshareActions);
  const lockedGroupIds = useKeyStore((s) => s.lockedGroupIds);

  // Mark-as-read on its own isn't useful in a glance, so a discard also
  // clears the event from the unread count.
  const discard = useCallback((eventId: number) => {
    markEventRead(eventId);
    dismissEvent(eventId);
  }, [markEventRead, dismissEvent]);

  useEffect(() => {
    // One read per open boundary, and only when nothing has been loaded yet:
    // reopening a populated preview must not hit the network again.
    if (!open || read.status !== "idle") return;
    void loadActivity().catch(() => {
      // The store carries the failure; the retry control renders it.
    });
  }, [open, read.status]);

  const retry = useCallback(() => {
    void loadActivity().catch(() => {
      // Same as above: the error lives in the store.
    });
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
  const reshareGroups = useGroupSnapshots(Object.keys(pendingReshares));
  const reshareCards = useMemo(
    () => bellReshareCards(reshareGroups, meId, { lockedGroupIds, pendingReshares, reshareActions }),
    [reshareGroups, meId, lockedGroupIds, pendingReshares, reshareActions],
  );
  // Each group renders once, capped at the count the preview granted, so a
  // tuple never appears twice.
  const reshareRuns = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { target } of reshareCards.slice(0, remainingRows)) {
      counts.set(target.groupId, (counts.get(target.groupId) ?? 0) + 1);
    }
    return Array.from(counts, ([groupId, count]) => ({ groupId, count }));
  }, [reshareCards, remainingRows]);
  const previewReshareCount = reshareRuns.reduce((sum, run) => sum + run.count, 0);
  const previewEvents = useMemo<GroupEvent[]>(
    () =>
      events
        .filter((event) => !dismissedIds.includes(event.id))
        .slice(0, remainingRows - previewReshareCount),
    [events, dismissedIds, remainingRows, previewReshareCount],
  );
  const actorNames = useMemo(() => displayNames(
    previewEvents.flatMap((event) => event.actor ? [event.actor] : []),
    { style: "full", viewerId: meId },
  ), [previewEvents, meId]);

  const previewGroupIds = useMemo(
    () => Array.from(new Set(previewEvents.map((event) => event.groupId))),
    [previewEvents],
  );
  const groups = useGroupSnapshots(previewGroupIds);

  const empty =
    previewApprovals.length === 0 &&
    previewInvitations.length === 0 &&
    previewReshareCount === 0 &&
    previewEvents.length === 0 &&
    read.status === "ready";

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverContent anchor={anchor} side="bottom" align="end" aria-label="Notificações" className="gap-3 p-3">
        <div className="flex min-h-11 items-center justify-between gap-2">
          <PopoverTitle>Notificações</PopoverTitle>
          {/* Shown while any loaded event survives, even when invitations
              crowd the preview so event rows never render. */}
          {discardableEvents.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="-mr-1 rounded-full text-xs text-primary-text"
              onClick={() => {
                discardableEvents.forEach((event) => discard(event.id));
                haptics.impact();
              }}
            >
              Descartar todas
            </Button>
          )}
        </div>

        {read.status === "loading" && previewEvents.length === 0 && (
          <div className="space-y-2" aria-hidden="true">
            <div className="h-12 animate-pulse rounded-lg bg-muted" />
            <div className="h-12 animate-pulse rounded-lg bg-muted" />
          </div>
        )}

        {/* A failed read is not an empty inbox, and must never claim to be. */}
        {read.status === "error" && previewEvents.length === 0 && (
          <div className="rounded-lg border border-dashed p-3 text-center">
            <p className="text-sm text-muted-foreground">Não conseguimos carregar a atividade.</p>
            <Button size="sm" variant="outline" className="mt-2" onClick={retry}>
              Tentar de novo
            </Button>
          </div>
        )}

        {empty && (
          <p className="py-4 text-center text-sm text-muted-foreground">Nenhuma notificação</p>
        )}

        {(previewApprovals.length > 0 || previewInvitations.length > 0 || previewReshareCount > 0 || previewEvents.length > 0) && (
          <ul className="flex min-h-0 flex-col divide-y divide-border overflow-y-auto overscroll-contain">
            {previewApprovals.map((row) => (
              <li key={row.id}>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-auto min-h-11 w-full justify-start gap-2.5 rounded-xl p-2 text-left"
                  aria-label="Novo aparelho quer acessar suas contas"
                  onClick={() => {
                    haptics.tap();
                    onOpenApproval(row);
                  }}
                >
                  <Smartphone aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block whitespace-normal text-sm font-semibold">Novo aparelho quer acessar suas contas</span>
                    <span className="block truncate text-xs text-muted-foreground">{row.deviceLabel}, {timeAgo(row.createdAt)}</span>
                  </span>
                </Button>
              </li>
            ))}
            {previewInvitations.map((snapshot) => (
              <InvitationRow
                key={snapshot.group.id}
                snapshot={snapshot}
                meId={meId}
                busy={pendingGroupId === snapshot.group.id}
                onAccept={() => {
                  void accept(snapshot.group.id);
                }}
                onDecline={() => {
                  void decline(snapshot.group.id);
                }}
              />
            ))}
            {reshareRuns.map((run) => (
              <li key={run.groupId} className="py-2">
                {reshareRuns.length > 1 && (
                  <p className="mb-2 truncate text-xs text-muted-foreground">
                    {getGroupName(run.groupId, reshareGroups, meId)}
                  </p>
                )}
                <GroupKeyringActions groupId={run.groupId} variant="bell" limit={run.count} />
              </li>
            ))}
            <AnimatePresence initial={false}>
            {previewEvents.map((event) => {
              const nameOf = makeNameOf(event.groupId, groups, meId);
              const actorName = (event.actorId ? actorNames.get(event.actorId) : undefined) ?? event.actor?.name ?? (event.actorId ? nameOf(event.actorId) : "Alguém");
              return (
                <motion.li
                  key={event.id}
                  className="overflow-hidden"
                  initial={reducedMotion ? false : { height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={reducedMotion ? undefined : { height: 0, opacity: 0, transition: { duration: 0.22, delay: 0.08, ease: easeOut } }}
                  transition={{ duration: 0.22, ease: easeOut }}
                >
                  <NotificationRow
                    eventId={event.id}
                    unread={isEventUnread(event, readIds, viewedAt)}
                    href={event.expenseId ? `/app/bill/${event.expenseId}` : "/app/activity"}
                    onNavigate={() => {
                      markEventRead(event.id);
                      onOpenChange(false);
                    }}
                    onDiscard={() => discard(event.id)}
                  >
                    <UserAvatar
                      id={event.actorId ?? actorName}
                      name={event.actor?.name ?? actorName}
                      avatarUrl={event.actor?.avatarUrl}
                      size="sm"
                      isBot={event.actor?.isBot}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-1 text-sm leading-snug">
                        {describeEvent(event, {
                          actorName,
                          nameOf,
                          expenseTitle: event.expenseTitle,
                          viewerId: meId,
                        })}
                      </p>
                      <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                        <span className="truncate" title={getGroupName(event.groupId, groups, meId)}>{getGroupName(event.groupId, groups, meId)}</span>
                        <time className="shrink-0" dateTime={event.createdAt}>{formatRelativeDate(event.createdAt)}</time>
                      </p>
                    </div>
                  </NotificationRow>
                </motion.li>
              );
            })}
            </AnimatePresence>
          </ul>
        )}

        <div className="flex shrink-0 gap-2 border-t border-border pt-2">
          <Link
            href="/app/scan-invite"
            onClick={() => onOpenChange(false)}
            className={buttonVariants({ variant: "ghost", className: "h-11 flex-1" })}
          >
            Ler convite
          </Link>
          <Link
            href="/app/activity"
            onClick={() => onOpenChange(false)}
            className={buttonVariants({ variant: "ghost", className: "h-11 flex-1" })}
          >
            Ver atividade
          </Link>
        </div>
      </PopoverContent>
      {declineDialog}
    </Popover>
  );
}
