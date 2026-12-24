"use client";

import { Bell } from "lucide-react";
import { haptics } from "@/shared/device/haptics";
import { IconButton } from "@/shared/ui/icon-button";

export function NotificationsBell({
  bellCount,
  unread,
  onOpen,
}: {
  bellCount: number;
  unread: boolean;
  onOpen: (anchor: HTMLElement) => void;
}) {
  return (
    <IconButton
      aria-label={`Notificações${bellCount > 0 ? `, ${bellCount} pendente${bellCount > 1 ? "s" : ""}` : ""}${unread ? ", atividade nova" : ""}`}
      onClick={(event) => {
        haptics.tap();
        onOpen(event.currentTarget);
      }}
      className="relative rounded-full"
    >
      <Bell className="size-5" aria-hidden="true" />
      {bellCount > 0 && (
        <span
          aria-hidden="true"
          className="absolute right-1.5 top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 text-2xs font-bold text-destructive-foreground"
        >
          {bellCount}
        </span>
      )}
      {unread && <span aria-hidden="true" className="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-primary" />}
    </IconButton>
  );
}
