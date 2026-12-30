"use client";

import { UserPlus } from "lucide-react";
import { useKeyedWhatsAppShare } from "@/groups/ui/invite/use-keyed-whatsapp-share";
import { GroupAvatarImage } from "@/groups/ui/profile/group-avatar";
import type { RecentRoomActivity, RoomItem, RoomParticipant } from "@/rooms/domain/room";
import { RoomActivity } from "@/rooms/ui/board/room-activity";
import { RoomNumberCard, type RoomNumberCardProps } from "@/rooms/ui/share/room-number-card";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogTrigger } from "@/shared/ui/dialog";
import { Money } from "@/shared/ui/money";
import { ShareDialogContent, ShareLinkControls, SharePanel, type ShareLinkState } from "@/shared/ui/share-panel";

interface RoomShareProps {
  url: string | null;
  number?: RoomNumberCardProps;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roomTitle?: string;
  totalCents?: number;
  selfParticipantId: string;
  primary: boolean;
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
  number,
  open,
  onOpenChange,
  roomTitle,
  totalCents,
  selfParticipantId,
  primary,
  rotating,
  rotationDisabled,
  errorMessage,
  onRotate,
  latestActivity = null,
  participants = [],
  items = [],
  connected = false,
}: RoomShareProps) {
  const shareKeyed = useKeyedWhatsAppShare(open);
  const name = roomTitle ?? "Sala de itens";
  const link: ShareLinkState =
    url === null
      ? {
          status: "missing",
          note: "O link desta sala não está neste aparelho. Se gerar outro, o atual para de funcionar.",
          creating: rotating,
          disabled: rotationDisabled,
          onCreate: onRotate,
        }
      : { status: "ready", url, replacing: rotating };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger
        render={<Button type="button" variant={primary ? "default" : "outline"} className="h-11 rounded-full px-4" />}
      >
        <UserPlus className="size-4" aria-hidden="true" />
        Convidar
      </DialogTrigger>
      <ShareDialogContent title="Chamar pra sala">
        <SharePanel
          link={link}
          codeLabel="QR code do convite"
          face={<GroupAvatarImage name={name} src={null} size="sm" />}
          name={name}
          detail={totalCents === undefined ? "Cada um marca o seu" : <Money cents={totalCents} size="sm" />}
          message={roomTitle === undefined ? "Marque o que você consumiu no Dividimos!" : `Marque o que você consumiu em "${roomTitle}" no Dividimos!`}
          onWhatsApp={(share) => void shareKeyed(share)}
          alternative={url !== null && number && <RoomNumberCard {...number} />}
          footer={url !== null && <ShareLinkControls onReplace={onRotate} replacing={rotating} disabled={rotationDisabled} />}
        >
          {errorMessage && (
            <p role="alert" className="text-sm text-destructive-text">
              {errorMessage}
            </p>
          )}
          <RoomActivity
            activity={latestActivity}
            participants={participants}
            items={items}
            selfParticipantId={selfParticipantId}
            connected={connected}
          />
        </SharePanel>
      </ShareDialogContent>
    </Dialog>
  );
}
