"use client";

import { Undo2 } from "lucide-react";
import type { GroupEvent } from "@/conversations/domain/message";
import { UserAvatar } from "@/people/ui/user-avatar";
import { haptics } from "@/shared/device/haptics";
import { formatRelativeDate } from "@/shared/kernel/dates";
import { Button } from "@/shared/ui/button";

interface ActivityRowCardProps {
  event: GroupEvent;
  actorName: string;
  sentence: string;
  groupLabel: string;
  isUndoing: boolean;
  onViewPayment: (anchor: HTMLElement) => void;
  onUndo: ((anchor: HTMLElement) => void) | undefined;
}

export function ActivityRowCard({
  event,
  actorName,
  sentence,
  groupLabel,
  isUndoing,
  onViewPayment,
  onUndo,
}: ActivityRowCardProps) {
  return (
    <div className="flex items-center gap-3">
      <UserAvatar
        id={event.actorId ?? undefined}
        name={event.actor?.name ?? actorName}
        avatarUrl={event.actor?.avatarUrl}
        size="sm"
        isBot={event.actor?.isBot}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm leading-5" title={sentence}>{sentence}</p>
        <div className="flex h-6 items-center gap-2">
          <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={groupLabel}>
            <span>{groupLabel}</span>
            <span aria-hidden="true"> · </span>
            <time dateTime={event.createdAt}>{formatRelativeDate(event.createdAt)}</time>
          </p>
          {event.settlementId !== null && (
            <Button
              variant="ghost"
              size="sm"
              className="-my-2.5 shrink-0 px-1.5 text-xs text-muted-foreground hover:bg-transparent hover:text-foreground dark:hover:bg-transparent"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                haptics.tap();
                onViewPayment(e.currentTarget);
              }}
              data-testid="activity-view-settlement"
            >
              Ver pagamento
            </Button>
          )}
          {onUndo && (
            <Button
              variant="ghost"
              size="sm"
              className="-my-2.5 shrink-0 px-1.5 text-xs text-muted-foreground hover:bg-transparent hover:text-destructive-text dark:hover:bg-transparent"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onUndo(e.currentTarget);
              }}
              pending={isUndoing}
              pendingLabel="Desfazendo…"
              data-testid="activity-undo-settlement"
            >
                  <Undo2 className="h-3 w-3" />
                  Desfazer
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
