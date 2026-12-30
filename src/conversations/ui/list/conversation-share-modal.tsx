"use client";

import toast from "react-hot-toast";
import { GroupInviteContacts } from "@/groups/ui/invite/group-invite-contacts";
import { useInviteContacts } from "@/groups/ui/invite/use-invite-contacts";
import type { Me } from "@/people/domain/person";
import { UserAvatar } from "@/people/ui/user-avatar";
import type { KeyedLinkShare } from "@/shared/device/share";
import { buildWhatsAppLink } from "@/shared/device/whatsapp-link";
import { Dialog } from "@/shared/ui/dialog";
import { ShareDialogContent, SharePanel } from "@/shared/ui/share-panel";

interface ConversationShareModalProps {
  open: boolean;
  onClose: () => void;
  me: Me;
}

function openWhatsApp({ message, url, phone }: KeyedLinkShare): Promise<"dispatched"> {
  window.open(buildWhatsAppLink(`${message}\n${url}`, phone), "_blank");
  return Promise.resolve("dispatched");
}

export function ConversationShareModal({ open, onClose, me }: ConversationShareModalProps) {
  const url = open ? `${window.location.origin}/u/${me.handle}` : null;
  const message = `Me adiciona no Dividimos, sou @${me.handle}:`;
  const invites = useInviteContacts({ open, url, message, send: openWhatsApp });

  if (url === null) return null;

  function sendToAll() {
    const unsent = invites.contacts.filter((contact) => !contact.sent);
    for (const contact of unsent) invites.sendTo(contact.phone);
    toast.success(`Abrindo WhatsApp para ${unsent.length} contatos`);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <ShareDialogContent title="Seu perfil">
        <SharePanel
          link={{ status: "ready", url }}
          codeLabel={`QR code do perfil de ${me.name}`}
          face={<UserAvatar id={me.id} name={me.name} avatarUrl={me.avatarUrl} size="sm" />}
          name={me.name}
          detail={`@${me.handle}`}
          message={message}
          onWhatsApp={(share) => void openWhatsApp(share)}
        >
          <GroupInviteContacts invites={invites} sendLabel="Enviar" onSendAll={sendToAll} />
        </SharePanel>
      </ShareDialogContent>
    </Dialog>
  );
}
