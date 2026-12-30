"use client";

import { describeEvent } from "@/conversations/domain/event-copy";
import { facesOf } from "@/conversations/domain/event-faces";
import type { GroupEvent } from "@/conversations/domain/message";
import { getGroupName, personIn, shortNamesIn } from "@/groups/domain/event-names";
import { UserAvatar } from "@/people/ui/user-avatar";
import { GroupPersonAvatar } from "@/settlements/ui/balances/group-person-avatar";
import { formatRelativeDate } from "@/shared/kernel/dates";
import { cn } from "@/shared/ui/cn";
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
  const { groups } = preview;
  const group = groups[event.groupId];
  const names = shortNamesIn(group, meId);
  const [face] = facesOf([event], (id) => personIn(group, id));
  const groupName = getGroupName(event.groupId, groups, meId);
  const unread = isEventUnread(event, preview.readIds, preview.viewedAt);
  return (
    <NotificationRow
      eventId={event.id}
      unread={unread}
      href={event.expenseId ? `/app/bill/${event.expenseId}` : "/app/activity"}
      onNavigate={() => {
        preview.markEventRead(event.id);
        onClose();
      }}
      onDiscard={() => preview.discard(event.id)}
      avatar={
        face ? (
          <GroupPersonAvatar person={face} />
        ) : (
          <UserAvatar id={event.groupId} name={groupName} avatarUrl={null} size="sm" />
        )
      }
    >
      <div className="min-w-0 flex-1">
        <p className={cn("text-sm leading-5 wrap-break-word", unread && "font-semibold")}>
          {describeEvent(event, {
            viewerId: meId,
            nameOf: (id) => names.get(id) ?? null,
            isDm: group?.group.kind === "dm",
          })}
        </p>
        <p className="flex flex-wrap items-baseline gap-x-2 text-xs leading-4 text-muted-foreground">
          <span className="max-w-full wrap-break-word">{groupName}</span>
          <time className="shrink-0" dateTime={event.createdAt}>
            {formatRelativeDate(event.createdAt)}
          </time>
        </p>
      </div>
    </NotificationRow>
  );
}
