"use client";

import { describeEvent } from "@/conversations/domain/event-copy";
import type { GroupEvent } from "@/conversations/domain/message";
import { getGroupName, makeNameOf } from "@/groups/domain/event-names";
import { UserAvatar } from "@/people/ui/user-avatar";
import { formatRelativeDate } from "@/shared/kernel/dates";
import { isEventUnread } from "@/shell/domain/unread-activity";
import { NotificationRow } from "./notification-row";
import type { NotificationsPreview } from "./use-notifications-preview";

type EventNotificationProps = {
  event: GroupEvent;
  preview: NotificationsPreview;
  meId: string;
  onClose: () => void;
};

export function EventNotification({ event, preview, meId, onClose }: EventNotificationProps) {
  const { groups, actorNames } = preview;
  const nameOf = makeNameOf(event.groupId, groups, meId);
  const actorName = (event.actorId ? actorNames.get(event.actorId) : undefined) ?? event.actor?.name ?? (event.actorId ? nameOf(event.actorId) : "Alguém");
  const groupName = getGroupName(event.groupId, groups, meId);
  return (
    <NotificationRow
      eventId={event.id}
      unread={isEventUnread(event, preview.readIds, preview.viewedAt)}
      href={event.expenseId ? `/app/bill/${event.expenseId}` : "/app/activity"}
      onNavigate={() => {
        preview.markEventRead(event.id);
        onClose();
      }}
      onDiscard={() => preview.discard(event.id)}
    >
      <UserAvatar
        id={event.actorId ?? undefined}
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
          <span className="truncate" title={groupName}>{groupName}</span>
          <time className="shrink-0" dateTime={event.createdAt}>{formatRelativeDate(event.createdAt)}</time>
        </p>
      </div>
    </NotificationRow>
  );
}
