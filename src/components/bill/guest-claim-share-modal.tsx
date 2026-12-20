"use client";

import type { ReactNode } from "react";
import { Copy, ExternalLink } from "lucide-react";
import { useEffect, useRef } from "react";
import toast from "react-hot-toast";
import { useClientOnly } from "@/hooks/use-client-only";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { buildClaimUrl, type ClaimCredential } from "@/lib/claim-qr";
import { formatBRL } from "@/lib/currency";
import { copyText } from "@/lib/platform/clipboard";
import { isShareSupported, shareLink } from "@/lib/platform/share";
import { qrToCanvas } from "@/lib/qr";

interface GuestClaimShareModalProps {
  open: boolean;
  onClose: () => void;
  guestName: string;
  /** Transient credential from the issuer response; null while closed. */
  credential: ClaimCredential | null;
  shareAmountCents?: number;
  expenseTitle: string;
  footer?: ReactNode;
}

export function GuestClaimShareModal({
  open,
  onClose,
  guestName,
  credential,
  shareAmountCents,
  expenseTitle,
  footer,
}: GuestClaimShareModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const canShare = useClientOnly(isShareSupported);

  // The credential lives only in the fragment; buildClaimUrl never puts it in
  // a path, query, or header. With no transient credential there is nothing to show.
  const claimUrl = credential ? buildClaimUrl(credential) : "";

  useEffect(() => {
    if (!open || !claimUrl || !canvasRef.current) return;
    // A failed paint just leaves the canvas untouched; no state follows,
    // so only the rejection needs handling.
    void qrToCanvas(canvasRef.current, claimUrl, {
      width: 240,
      margin: 2,
      color: { dark: "#1a1d2e", light: "#ffffff" },
    }).catch(() => {});
  }, [open, claimUrl]);

  const shareText = shareAmountCents
    ? `Participe da conta "${expenseTitle}" no Dividimos! Sua parte: ${formatBRL(shareAmountCents)}`
    : `Participe da conta "${expenseTitle}" no Dividimos!`;

  const handleShare = async () => {
    if (!canShare) {
      if (await copyText(`${shareText}\n${claimUrl}`)) toast.success("Link copiado!");
      else toast.error("Não deu pra copiar");
      return;
    }
    const outcome = await shareLink({ title: "Dividimos", text: shareText, url: claimUrl });
    if (outcome === "unsupported") toast.error("Erro ao compartilhar");
  };

  const handleCopy = async () => {
    if (await copyText(claimUrl)) toast.success("Link copiado!");
    else toast.error("Não deu pra copiar");
  };

  if (!open || credential === null) return null;

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        variant="center"
        className="z-guest-claim gap-0 p-6 sm:rounded-3xl"
        overlayClassName="z-guest-claim bg-black/40 backdrop-blur-sm"
      >
        <DialogHeader className="mb-4">
          <DialogTitle>{guestName}</DialogTitle>
          {shareAmountCents != null && shareAmountCents > 0 && (
            <DialogDescription>
              Parte: {formatBRL(shareAmountCents)}
            </DialogDescription>
          )}
        </DialogHeader>

        <div className="flex justify-center rounded-2xl bg-white p-4">
          <canvas ref={canvasRef} />
        </div>

        <p className="mt-3 text-center text-xs text-muted-foreground">
          Escaneie o QR code para entrar na conta
        </p>

        <div className="mt-4 space-y-2">
          {canShare && (
            <Button className="w-full gap-2" variant="outline" onClick={handleShare}>
              <ExternalLink className="h-4 w-4" />
              Compartilhar
            </Button>
          )}
          <Button
            variant="outline"
            className="w-full gap-2"
            onClick={handleCopy}
          >
            <Copy className="h-4 w-4" />
            Copiar link
          </Button>
        </div>
        {footer}
      </DialogContent>
    </Dialog>
  );
}
