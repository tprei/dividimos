"use client";

import { UserAvatar } from "@/people/ui/user-avatar";
import { buildWhatsAppLink } from "@/shared/device/whatsapp-link";
import { Dialog } from "@/shared/ui/dialog";
import { ShareDialogContent, SharePanel } from "@/shared/ui/share-panel";

interface ProfileShareModalProps {
  id: string;
  open: boolean;
  onClose: () => void;
  handle: string;
  name: string;
  avatarUrl?: string | null;
}

export function ProfileShareModal({ id, open, onClose, handle, name, avatarUrl }: ProfileShareModalProps) {
  if (!open) return null;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <ShareDialogContent title="Seu perfil">
        <SharePanel
          link={{ status: "ready", url: `${window.location.origin}/u/${handle}` }}
          codeLabel={`QR code do perfil de ${name}`}
          face={<UserAvatar id={id} name={name} avatarUrl={avatarUrl} size="sm" />}
          name={name}
          detail={`@${handle}`}
          message={`Me adiciona no Dividimos, sou @${handle}:`}
          onWhatsApp={({ message, url }) => window.open(buildWhatsAppLink(`${message}\n${url}`), "_blank")}
        />
      </ShareDialogContent>
    </Dialog>
  );
}
