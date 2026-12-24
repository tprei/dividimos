"use client";

import { Send } from "lucide-react";
import { useCallback, useState } from "react";
import toast from "react-hot-toast";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/shared/ui/dialog";
import { Button } from "@/shared/ui/button";
import { useClientOnly } from "@/shared/device/use-client-only";
import { isContactPickerSupported, pickContacts } from "@/people/infrastructure/phone-contacts";
import { buildWhatsAppLink } from "@/shared/device/whatsapp-link";
import { copyText } from "@/shared/device/clipboard";
import { isShareSupported, shareLink } from "@/shared/device/share";
import { QrCode } from "@/shared/ui/qr-code";
import { haptics } from "@/shared/device/haptics";
import {
  ShareContactList,
  type SelectedContact,
} from "@/conversations/ui/list/share-contact-list";
import { ShareActions } from "@/conversations/ui/list/share-actions";

interface ConversationShareModalProps {
  open: boolean;
  onClose: () => void;
  handle: string;
}

export function ConversationShareModal({
  open,
  onClose,
  handle,
}: ConversationShareModalProps) {
  const canShare = useClientOnly(isShareSupported);
  const hasContactPicker = useClientOnly(isContactPickerSupported);
  const [contacts, setContacts] = useState<SelectedContact[]>([]);
  const [picking, setPicking] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (!open) setContacts([]);
  }

  const appUrl =
    typeof window !== "undefined" ? `${window.location.origin}/u/${handle}` : "";

  const inviteMessage = `Me adicione no Dividimos! Meu usuário é @${handle}`;

  const handleShare = useCallback(async () => {
    if (!canShare) {
      if (await copyText(`${inviteMessage}\n${appUrl}`)) toast.success("Mensagem copiada!");
      else toast.error("Não deu pra copiar");
      return;
    }
    const outcome = await shareLink({
      title: "Dividimos",
      text: inviteMessage,
      url: appUrl,
    });
    if (outcome === "unsupported") toast.error("Erro ao compartilhar");
  }, [canShare, inviteMessage, appUrl]);

  const handleCopy = useCallback(async () => {
    if (await copyText(`${inviteMessage}\n${appUrl}`)) { haptics.success(); toast.success("Mensagem copiada"); }
    else toast.error("Não deu pra copiar");
  }, [inviteMessage, appUrl]);

  const handleWhatsAppDirect = useCallback(() => {
    const url = buildWhatsAppLink(`${inviteMessage}\n${appUrl}`);
    window.open(url, "_blank");
  }, [inviteMessage, appUrl]);

  const handlePickContacts = useCallback(async () => {
    setPicking(true);
    const result = await pickContacts().finally(() => setPicking(false));

    if (result.status === "cancelled") return;
    if (result.status === "unsupported") {
      toast.error("Seu dispositivo não suporta escolher contatos do celular.");
      return;
    }
    if (result.status === "permission_denied") {
      toast.error("Permissão de contatos negada. Verifique as configurações do app.");
      return;
    }
    if (result.status === "error") {
      toast.error("Não foi possível abrir os contatos. Tente novamente.");
      return;
    }
    if (result.contacts.length === 0) {
      toast.error("Nenhum contato com telefone selecionado.");
      return;
    }

    setContacts((prev) => {
      const existingPhones = new Set(prev.map((c) => c.phone));
      const newContacts = result.contacts
        .filter((c) => !existingPhones.has(c.phone))
        .map((c) => ({ ...c, sent: false }));
      return [...prev, ...newContacts];
    });
  }, []);

  const handleSendToContact = useCallback(
    (phone: string) => {
      const url = buildWhatsAppLink(`${inviteMessage}\n${appUrl}`, phone);
      window.open(url, "_blank");
      setContacts((prev) =>
        prev.map((c) => (c.phone === phone ? { ...c, sent: true } : c)),
      );
    },
    [inviteMessage, appUrl],
  );

  const handleRemoveContact = useCallback((phone: string) => {
    setContacts((prev) => prev.filter((c) => c.phone !== phone));
  }, []);

  const unsentCount = contacts.filter((c) => !c.sent).length;

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent>
        <DialogTitle>Compartilhar convite</DialogTitle>
        <DialogDescription>@{handle}</DialogDescription>
        <div className="mx-auto rounded-2xl bg-paper p-3">
          <QrCode value={appUrl} label={`QR code do perfil de @${handle}`} className="w-50" />
        </div>

        {contacts.length > 0 && (
          <ShareContactList
            contacts={contacts}
            onRemove={handleRemoveContact}
            onSend={handleSendToContact}
          />
        )}

        {unsentCount > 1 && (
          <Button
            className="w-full gap-2"
            onClick={() => {
              const unsent = contacts.filter((c) => !c.sent);
              for (const c of unsent) {
                handleSendToContact(c.phone);
              }
              toast.success(
                `Abrindo WhatsApp para ${unsent.length} contatos`,
              );
            }}
          >
            <Send className="h-4 w-4" />
            Enviar para todos ({unsentCount})
          </Button>
        )}

        <ShareActions
          canShare={canShare}
          hasContactPicker={hasContactPicker}
          picking={picking}
          hasContacts={contacts.length > 0}
          onPickContacts={handlePickContacts}
          onWhatsAppDirect={handleWhatsAppDirect}
          onShare={handleShare}
          onCopy={handleCopy}
        />

        <p className="text-center text-xs text-muted-foreground">
          Seus contatos não são enviados para nossos servidores
        </p>
      </DialogContent>
    </Dialog>
  );
}
