"use client";

import { Copy, MessageCircle, QrCode as QrCodeIcon, RefreshCw, Share2, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";
import { Button } from "@/components/ui/button";
import { GuestAvatar } from "@/components/shared/guest-avatar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useClientOnly } from "@/hooks/use-client-only";
import { useKeyedWhatsAppShare } from "@/hooks/use-keyed-whatsapp-share";
import { buildClaimUrl } from "@/lib/claim-qr";
import {
  clearClaimToken,
  isCurrentSeal,
  readClaimTokenEntry,
  readyOwnerId,
  writeClaimToken,
  type CachedClaimToken,
} from "@/lib/claim-token-cache";
import { useAppStore } from "@/stores/app-store";
import { useKeyStore } from "@/stores/key-store";
import { getAuthGeneration } from "@/lib/sync/client";
import { formatBRL } from "@/lib/currency";
import { ledgerErrorMessage } from "@/lib/sync/errors";
import { createGuestClaimToken, revokeGuestClaimToken } from "@/lib/sync/mutations-group";
import { refreshExpense } from "@/lib/sync/refresh";
import { copyText } from "@/lib/platform/clipboard";
import { isShareSupported, shareLink } from "@/lib/platform/share";
import { QrCode } from "@/components/shared/qr-code";
import type { GuestParticipant } from "@/types/ledger";
import { haptics } from "@/hooks/use-haptics";

/** The account entitled to this device's claim cache right now, or null after a switch or lock. */
function sessionClaimOwner(): string | null {
  return readyOwnerId({ status: useKeyStore.getState().status, userId: useAppStore.getState().me?.id ?? null });
}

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
  const [entry, setEntry] = useState<CachedClaimToken | null>(null);
  const keyStatus = useKeyStore((s) => s.status);
  const meId = useAppStore((s) => s.me?.id ?? null);
  const ownerId = readyOwnerId({ status: keyStatus, userId: meId });
  const epochs = useKeyStore((s) => s.groupEpochs);
  const [working, setWorking] = useState<"issue" | "revoke" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const inFlightRef = useRef(false);


  const issue = useCallback(async () => {
    const owner = ownerId;
    const auth = getAuthGeneration();
    if (inFlightRef.current || owner === null) return;
    inFlightRef.current = true;
    setWorking("issue");
    try {
      const next = await createGuestClaimToken({ guestId: guest.id, groupId });
      if (sessionClaimOwner() !== owner || getAuthGeneration() !== auth) return;
      writeClaimToken(guest.id, owner, next);
      setEntry(next);
      setConfirming(false);
      await refreshExpense(expenseId);
    } catch (error) {
      if (sessionClaimOwner() === owner && getAuthGeneration() === auth) toast.error(ledgerErrorMessage(error));
    } finally {
      inFlightRef.current = false;
      setWorking(null);
    }
  }, [guest.id, groupId, expenseId, ownerId]);

  const revoke = useCallback(async () => {
    const owner = ownerId;
    const auth = getAuthGeneration();
    if (inFlightRef.current || owner === null) return;
    inFlightRef.current = true;
    setWorking("revoke");
    try {
      await revokeGuestClaimToken(guest.id);
      if (sessionClaimOwner() !== owner || getAuthGeneration() !== auth) return;
      clearClaimToken(guest.id);
      setEntry(null);
      setConfirming(false);
      await refreshExpense(expenseId);
    } catch (error) {
      if (sessionClaimOwner() === owner && getAuthGeneration() === auth) toast.error(ledgerErrorMessage(error));
    } finally {
      inFlightRef.current = false;
      setWorking(null);
    }
  }, [guest.id, expenseId, ownerId]);

  useEffect(() => {
    if (!open) return;
    setConfirming(false);
    if (guest.claimedBy) {
      if (ownerId !== null) clearClaimToken(guest.id);
      setEntry(null);
      return;
    }
    if (ownerId === null) {
      setEntry(null);
      return;
    }
    // Opening only reads the local cache: a popover boundary must never
    // generate or revoke a link on its own. Issuing is an explicit action.
    setEntry(readClaimTokenEntry(guest.id, ownerId));
  }, [open, guest.id, guest.claimedBy, ownerId]);

  const usable = entry !== null && isCurrentSeal(entry.sealedAt, epochs);
  const credential = usable && entry !== null ? { token: entry.token, linkKey: entry.linkKey } : null;
  const expiresAt = credential !== null && entry !== null ? entry.expiresAt : null;
  const claimUrl = credential ? buildClaimUrl(credential) : null;
  const keyed = credential !== null && credential.linkKey !== null;
  const canReplace = guest.claimedBy === null;

  const shareText = `Participe da conta "${expenseTitle}" no Dividimos! Sua parte: ${formatBRL(shareCents)}`;
  const whatsappUrl = claimUrl && !keyed
    ? `https://wa.me/?text=${encodeURIComponent(`${shareText}\n${claimUrl}`)}`
    : null;

  function handleKeyedWhatsApp() {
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
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <div className="flex items-center gap-3 pr-8">
            <GuestAvatar id={guest.id} name={guest.displayName} size="md" />
            <div className="min-w-0 flex-1">
              <DialogTitle className="break-words">Convidar {guest.displayName}</DialogTitle>
              <p className="mt-0.5 text-sm font-semibold text-primary">
                Parte de {formatBRL(shareCents)} em {expenseTitle}
              </p>
            </div>
          </div>
          <DialogDescription className="text-xs text-muted-foreground">
            O QR code ou link guarda a parte do convidado até ele criar conta.
          </DialogDescription>
          {claimUrl ? (
            <div className="grid gap-2">
              {qrOpen && (
                <div id="guest-claim-qr" className="flex flex-col items-center gap-2 rounded-2xl border border-primary/20 bg-primary/5 p-4">
                  <div className="rounded-xl bg-paper p-2.5 shadow-xs">
                    <QrCode
                      value={claimUrl}
                      label={`QR code do convite de ${guest.displayName}`}
                      className="w-50"
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Convite de {guest.displayName}
                  </p>
                </div>
              )}
              {keyed ? (
                <Button
                  type="button"
                  variant="default"
                  className="w-full font-medium"
                  onClick={handleKeyedWhatsApp}
                >
                  <MessageCircle className="size-4" />
                  Enviar no WhatsApp
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="default"
                  nativeButton={false}
                  className="w-full font-medium"
                  render={<a href={whatsappUrl ?? undefined} target="_blank" rel="noopener noreferrer" aria-label="Enviar pelo WhatsApp" />}
                >
                  <MessageCircle className="size-4" />
                  Enviar no WhatsApp
                </Button>
              )}
              {canShare && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  onClick={() => void handleShare()}
                >
                  <Share2 className="size-4" />
                  Compartilhar
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => void handleCopy()}
              >
                <Copy className="size-4" />
                Copiar link
              </Button>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                aria-expanded={qrOpen}
                aria-controls="guest-claim-qr"
                onClick={() => setQrOpen((shown) => !shown)}
              >
                <QrCodeIcon className="size-4" aria-hidden="true" />
                {qrOpen ? "Ocultar QR code" : "Mostrar QR code"}
              </Button>
              {expiresAt && (
                <p className="text-xs text-muted-foreground">
                  Expira em {new Date(expiresAt).toLocaleDateString("pt-BR")}
                </p>
              )}
              {/* The credential-bearing URL is shared, copied, or rendered
                  as a QR code that the app's own scanner reads; it is still
                  never printed as readable text. */}
              {canReplace && !confirming && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-full text-muted-foreground"
                  onClick={() => setConfirming(true)}
                >
                  <RefreshCw className="size-4" />
                  Substituir link
                </Button>
              )}
              {canReplace && confirming && (
                <div className="grid gap-2 rounded-xl border bg-muted/40 p-3">
                  <p className="text-xs text-muted-foreground">
                    Invalidar link atual?
                  </p>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="flex-1"
                      disabled={working !== null}
                      onClick={() => setConfirming(false)}
                    >
                      Cancelar
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      className="flex-1"
                      pending={working === "issue"}
                      pendingLabel="Substituindo…"
                      onClick={() => void issue()}
                    >
                      Substituir
                    </Button>
                  </div>
                </div>
              )}
              {canReplace && !confirming && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="w-full text-muted-foreground"
                  disabled={working !== null}
                  pending={working === "revoke"}
                  pendingLabel="Revogando…"
                  onClick={() => void revoke()}
                >
                  <Trash2 className="size-4" />
                  Revogar link
                </Button>
              )}
            </div>
          ) : (
            <div className="grid gap-2">
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={working !== null}
                pending={working === "issue"}
                pendingLabel="Gerando link…"
                onClick={() => void issue()}
              >
                <RefreshCw className="size-4" />
                Gerar link
              </Button>
              {guest.claimLinkGeneration > 0 && (
                <p role="status" className="text-xs text-muted-foreground">
                  O link atual só está salvo no aparelho onde foi gerado. Gere outro para
                  compartilhar daqui.
                </p>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
