"use client";

import { Copy, ExternalLink, Link2Off, MessageCircle, RefreshCw, Users } from "lucide-react";
import { useCallback } from "react";
import toast from "react-hot-toast";
import { InviteContactsList } from "@/groups/ui/invite/group-invite-contacts";
import { WHATSAPP_BUTTON_CLASS } from "@/groups/ui/invite/whatsapp-button-styles";
import { useClientOnly } from "@/shared/device/use-client-only";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/shared/ui/dialog";
import { haptics } from "@/shared/device/haptics";
import { useKeyedWhatsAppShare } from "@/groups/ui/invite/use-keyed-whatsapp-share";
import { useInviteContacts } from "@/groups/ui/invite/use-invite-contacts";
import { useInviteLink } from "@/groups/ui/invite/use-invite-link";
import { isContactPickerSupported } from "@/people/infrastructure/phone-contacts";
import { copyText } from "@/shared/device/clipboard";
import { isShareSupported, keyedWhatsAppUsesShareSheet, shareLink } from "@/shared/device/share";
import { BrandMark } from "@/shared/ui/brand-mark";
import { QrCode } from "@/shared/ui/qr-code";

interface GroupInviteModalProps {
  open: boolean;
  onClose: () => void;
  groupId: string;
  groupName: string;
}

export function GroupInviteModal({
  open,
  onClose,
  groupId,
  groupName,
}: GroupInviteModalProps) {
  const canShare = useClientOnly(isShareSupported);
  const hasContactPicker = useClientOnly(isContactPickerSupported);
  const usesShareSheet = useClientOnly(keyedWhatsAppUsesShareSheet);
  const shareKeyed = useKeyedWhatsAppShare(open);
  const {
    linkState,
    link,
    usable,
    joinUrl,
    deactivating,
    handleDeactivate,
    handleRegenerate,
  } = useInviteLink({ open, groupId });
  const inviteMessage = `Entre no grupo "${groupName}" no Dividimos!`;
  const { contacts, picking, handlePickContacts, handleSendToContact, handleRemoveContact } =
    useInviteContacts({ open, joinUrl, inviteMessage, shareKeyed });

  const handleShare = useCallback(async () => {
    if (!canShare) {
      if (await copyText(`${inviteMessage}\n${joinUrl}`)) { haptics.success(); toast.success("Link copiado"); }
      else toast.error("Não deu pra copiar");
      return;
    }
    const outcome = await shareLink({
      title: "Dividimos",
      text: inviteMessage,
      url: joinUrl,
    });
    if (outcome === "unsupported") toast.error("Erro ao compartilhar");
  }, [canShare, inviteMessage, joinUrl]);

  const handleCopy = useCallback(async () => {
    if (await copyText(joinUrl)) { haptics.success(); toast.success("Link copiado"); }
    else toast.error("Não deu pra copiar");
  }, [joinUrl]);

  const handleWhatsAppDirect = useCallback(() => {
    if (!joinUrl) return;
    haptics.tap();
    void shareKeyed({ message: inviteMessage, url: joinUrl });
  }, [shareKeyed, inviteMessage, joinUrl]);

  if (!open) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="gap-3">
        <DialogHeader>
          <DialogTitle>Convidar pro grupo</DialogTitle>
          <DialogDescription className="truncate" title={groupName}>{groupName}</DialogDescription>
        </DialogHeader>

          {linkState === "ready" && link !== null && usable ? (
            <>
              <div className="mx-auto flex w-fit justify-center rounded-2xl bg-paper p-2">
                <QrCode value={joinUrl || null} label="QR code do convite" className="size-40" />
              </div>
              <div className="flex justify-center">
                <Button
                  size="sm"
                  variant="ghost"
                  className="gap-1.5 text-xs text-muted-foreground hover:text-destructive-text"
                  pending={deactivating}
                  pendingLabel="Desativando…"
                  onClick={handleDeactivate}
                >
                  <Link2Off className="h-3 w-3" />
                  Desativar link
                </Button>
              </div>
            </>
          ) : linkState === "revoked" || linkState === "ready" ? (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed py-12">
              <p className="text-sm text-muted-foreground">
                {linkState === "ready" ? "Este link não pode mais ser usado aqui. Gere um novo para compartilhar." : "Nenhum link de convite ativo."}
              </p>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={handleRegenerate}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Gerar novo link
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 rounded-2xl border bg-muted/30 py-12">
              <BrandMark state="working" className="size-5" />
              <p className="text-xs text-muted-foreground">Gerando link...</p>
            </div>
          )}

          <InviteContactsList
            contacts={contacts}
            sendLabel={usesShareSheet ? "Compartilhar" : "Enviar"}
            onSend={handleSendToContact}
            onRemove={handleRemoveContact}
          />

          <div className="grid grid-cols-2 gap-2">
            {hasContactPicker && (
              <Button
                className="col-span-2 w-full gap-2"
                variant="outline"
                onClick={handlePickContacts}
                disabled={picking || !joinUrl}
              >
                <Users className="h-4 w-4" />
                {contacts.length > 0
                  ? "Adicionar mais contatos"
                  : "Escolher dos contatos"}
              </Button>
            )}

            <Button
              className={`col-span-2 w-full gap-2 ${WHATSAPP_BUTTON_CLASS}`}
              onClick={handleWhatsAppDirect}
              disabled={!joinUrl}
            >
              <MessageCircle className="h-4 w-4" />
              Enviar pelo WhatsApp
            </Button>

            {canShare && (
              <Button
                className="w-full gap-2"
                variant="outline"
                onClick={handleShare}
                disabled={!joinUrl}
              >
                <ExternalLink className="h-4 w-4" />
                Compartilhar
              </Button>
            )}

            <Button
              variant="outline"
              className={`w-full gap-2 ${canShare ? "" : "col-span-2"}`}
              onClick={handleCopy}
              disabled={!joinUrl}
            >
              <Copy className="h-4 w-4" />
              Copiar link
            </Button>
          </div>

          {hasContactPicker && <p className="text-center text-xs text-muted-foreground">Seus contatos ficam no seu dispositivo.</p>}
      </DialogContent>
    </Dialog>
  );
}
