"use client";

import { useState } from "react";
import toast from "react-hot-toast";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/shared/ui/dialog";
import { useClientOnly } from "@/shared/device/use-client-only";
import { useKeyedWhatsAppShare } from "@/groups/ui/invite/use-keyed-whatsapp-share";
import { formatBRL } from "@/shared/kernel/cents";
import { copyText } from "@/shared/device/clipboard";
import { isShareSupported, shareLink } from "@/shared/device/share";
import type { GuestParticipant } from "@/ledger/domain/expense-record";
import { haptics } from "@/shared/device/haptics";
import { GuestClaimLinkPanel } from "./guest-claim-link-panel";
import { useClaimLink } from "./use-claim-link";

interface GuestInviteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  guest: GuestParticipant;
  shareCents: number;
  expenseTitle: string;
  expenseId: string;
  groupId: string;
}

export function GuestInviteDialog({
  open,
  onOpenChange,
  guest,
  shareCents,
  expenseTitle,
  expenseId,
  groupId,
}: GuestInviteDialogProps) {
  const canShare = useClientOnly(isShareSupported);
  const shareKeyed = useKeyedWhatsAppShare(open);
  const [qrOpen, setQrOpen] = useState(false);
  const link = useClaimLink({ open, guest, groupId, expenseId });
  const { claimUrl } = link;

  const shareText = `Participe da conta "${expenseTitle}" no Dividimos! Sua parte: ${formatBRL(shareCents)}`;

  function handleWhatsApp() {
    if (claimUrl) void shareKeyed({ message: shareText, url: claimUrl });
  }

  async function handleShare() {
    if (!claimUrl) return;
    const outcome = await shareLink({ title: "Dividimos", text: shareText, url: claimUrl });
    if (outcome === "unsupported") toast.error("Não foi possível compartilhar");
  }

  async function handleCopy() {
    if (!claimUrl) return;
    if (await copyText(claimUrl)) { haptics.success(); toast.success("Link copiado"); }
    else { haptics.error(); toast.error("Não foi possível copiar o link"); }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <div className="flex items-center gap-3 pr-8">
          <GuestAvatar id={guest.id} name={guest.displayName} size="md" />
          <div className="min-w-0 flex-1">
            <DialogTitle className="break-words">Convidar {guest.displayName}</DialogTitle>
            <p className="mt-0.5 text-sm font-semibold text-primary-text">
              Parte de {formatBRL(shareCents)} em {expenseTitle}
            </p>
          </div>
        </div>
        <DialogDescription className="text-xs text-muted-foreground">
          O QR code ou link guarda a parte do convidado até ele criar conta.
        </DialogDescription>
        <GuestClaimLinkPanel
          guest={guest}
          link={link}
          canShare={canShare}
          qrOpen={qrOpen}
          setQrOpen={setQrOpen}
          onWhatsApp={handleWhatsApp}
          onShare={() => void handleShare()}
          onCopy={() => void handleCopy()}
        />
      </DialogContent>
    </Dialog>
  );
}
