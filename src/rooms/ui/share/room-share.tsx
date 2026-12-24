"use client";

import { QrCode as QrCodeIcon } from "lucide-react";
import type { RecentRoomActivity, RoomItem, RoomParticipant } from "@/rooms/domain/room";
import { RoomActivity } from "@/rooms/ui/board/room-activity";
import { InviteActions } from "@/rooms/ui/share/invite-actions";
import { useInviteLink } from "@/rooms/ui/share/use-invite-link";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/shared/ui/dialog";
import { QrCode } from "@/shared/ui/qr-code";

interface RoomShareProps {
  url: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rotating: boolean;
  rotationDisabled: boolean;
  errorMessage: string | null;
  onRotate: () => void;
  latestActivity?: RecentRoomActivity | null;
  participants?: RoomParticipant[];
  items?: RoomItem[];
  connected?: boolean;
}

export function RoomShare({
  url,
  open,
  onOpenChange,
  rotating,
  rotationDisabled,
  errorMessage,
  onRotate,
  latestActivity = null,
  participants = [],
  items = [],
  connected = false,
}: RoomShareProps) {
  const link = useInviteLink(url, open);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger
        render={<Button type="button" variant="ghost" className="min-w-11 px-0 sm:px-3" />}
      >
        <QrCodeIcon className="size-4" aria-hidden="true" />
        <span className="sr-only sm:not-sr-only">Convidar</span>
      </DialogTrigger>
      <DialogContent showCloseButton={!url}>
        <DialogHeader className="gap-1">
          <DialogTitle>Sala de itens</DialogTitle>
          <DialogDescription>Cada pessoa marca o que consumiu</DialogDescription>
        </DialogHeader>

        {url && (
          <div className="flex min-h-64 items-center justify-center rounded-2xl border bg-paper p-4">
            <QrCode value={rotating ? null : url} label="QR code do convite" className="w-60" />
          </div>
        )}

        {url === null && (
          <p className="text-sm text-muted-foreground">
            Gere um convite pra mostrar o QR.
          </p>
        )}

        {errorMessage && (
          <p role="alert" className="text-sm text-destructive-text">
            {errorMessage}
          </p>
        )}

        {link.shareFailed && (
          <p role="alert" className="text-sm text-destructive-text">
            Não foi possível compartilhar.
          </p>
        )}

        {link.copyFailed && (
          <p role="alert" className="text-sm text-destructive-text">
            Não foi possível copiar. Tente novamente.
          </p>
        )}
        <RoomActivity
          activity={latestActivity}
          participants={participants}
          items={items}
          connected={connected}
        />

        <InviteActions
          url={url}
          link={link}
          rotating={rotating}
          rotationDisabled={rotationDisabled}
          onRotate={onRotate}
          onEnter={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
