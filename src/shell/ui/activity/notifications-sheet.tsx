"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import Link from "next/link";
import { invitationOf } from "@/groups/application/group-lists";
import type { GroupSnapshot } from "@/groups/domain/group";
import { InvitationRow } from "@/groups/ui/list/invitation-row";
import { useInvitationActions } from "@/groups/ui/list/use-invitation-actions";
import type { DeviceApprovalRow } from "@/keys/infrastructure/device-approval-rpc";
import { haptics } from "@/shared/device/haptics";
import { easeOut } from "@/shared/ui/animations";
import { Button, buttonVariants } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverTitle } from "@/shared/ui/popover";
import { ContactRowSkeleton } from "@/shared/ui/skeleton";
import { ApprovalRow } from "./approval-row";
import { EventNotification } from "./event-notification";
import { useNotificationsPreview } from "./use-notifications-preview";

export interface NotificationsSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  invitations: GroupSnapshot[];
  approvals: DeviceApprovalRow[];
  onOpenApproval: (row: DeviceApprovalRow) => void;
  meId: string;
  anchor: HTMLElement | null;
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
  const preview = useNotificationsPreview({ open, invitations, approvals, meId });
  const reducedMotion = useReducedMotion();
  const { discardableEvents, events, read } = preview;

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverContent anchor={anchor} side="bottom" align="end" aria-label="Notificações" className="gap-3 p-3">
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
          <PopoverTitle>Notificações</PopoverTitle>
          {/* Shown while any loaded event survives, even when invitations
              crowd the preview so event rows never render. */}
          {discardableEvents.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              className="-mr-1 rounded-full text-xs text-primary-text"
              onClick={() => {
                discardableEvents.forEach((event) => preview.discard(event.id));
                haptics.impact();
              }}
            >
              Descartar todas
            </Button>
          )}
        </div>

        {read.status === "loading" && events.length === 0 && !preview.retrying && (
          <div role="status" aria-label="Carregando" className="space-y-2">
            <ContactRowSkeleton />
            <ContactRowSkeleton />
          </div>
        )}

        {/* A failed read is not an empty inbox, and must never claim to be. */}
        {(read.status === "error" || preview.retrying) && events.length === 0 && (
          <div className="rounded-lg border border-dashed p-3 text-center">
            <p className="text-sm text-muted-foreground">Não conseguimos carregar a atividade.</p>
            <Button
              size="sm"
              variant="outline"
              className="mt-2"
              pending={preview.retrying}
              pendingLabel="Tentando…"
              onClick={preview.retry}
            >
              Tentar de novo
            </Button>
          </div>
        )}

        {preview.isEmpty && read.status === "ready" && (
          <p className="py-4 text-center text-sm text-muted-foreground">Nenhuma notificação</p>
        )}

        {!preview.isEmpty && (
          <ul className="flex min-h-0 flex-col divide-y divide-border overflow-y-auto overscroll-contain">
            {preview.approvals.map((approval) => (
              <ApprovalRow key={approval.id} approval={approval} onOpen={() => onOpenApproval(approval)} />
            ))}
            {preview.invitations.map((snapshot) => (
              <li key={snapshot.group.id} className="shrink-0">
                <InvitationRow
                  invitation={invitationOf(snapshot, meId)}
                  pending={pendingGroupId === snapshot.group.id}
                  disabled={pendingGroupId !== null}
                  onAccept={(invitation) => void accept(invitation.groupId)}
                  onDecline={(invitation) => void decline(invitation.groupId)}
                  onOpen={() => onOpenChange(false)}
                />
              </li>
            ))}
            <AnimatePresence initial={false}>
              {events.map((event) => (
                <motion.li
                  key={event.id}
                  className="shrink-0 overflow-hidden"
                  initial={reducedMotion ? false : { height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={
                    reducedMotion
                      ? undefined
                      : { height: 0, opacity: 0, transition: { duration: 0.22, delay: 0.08, ease: easeOut } }
                  }
                  transition={{ duration: 0.22, ease: easeOut }}
                >
                  <EventNotification event={event} preview={preview} meId={meId} onClose={() => onOpenChange(false)} />
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}

        <div className="flex shrink-0 flex-wrap gap-2 border-t border-border pt-2">
          <Link
            href="/app/scan-invite"
            onClick={() => onOpenChange(false)}
            className={buttonVariants({ variant: "ghost", className: "h-11 flex-1" })}
          >
            Abrir convite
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
