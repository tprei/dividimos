import { Copy, MessageCircle, RefreshCw, Share2, Trash2, QrCode as QrCodeIcon } from "lucide-react";
import type { Dispatch, SetStateAction } from "react";
import { Button } from "@/shared/ui/button";
import { QrCode } from "@/shared/ui/qr-code";
import type { GuestParticipant } from "@/ledger/domain/expense-record";
import type { ClaimLink } from "./use-claim-link";

interface GuestClaimQrProps {
  guestName: string;
  claimUrl: string;
}

function GuestClaimQr({ guestName, claimUrl }: GuestClaimQrProps) {
  return (
    <div id="guest-claim-qr" className="flex flex-col items-center gap-2 rounded-2xl border border-primary/20 bg-primary/5 p-4">
      <div className="rounded-xl bg-paper p-2.5 shadow-xs">
        <QrCode
          value={claimUrl}
          label={`QR code do convite de ${guestName}`}
          className="w-50"
        />
      </div>
      <p className="text-xs text-muted-foreground">
        Convite de {guestName}
      </p>
    </div>
  );
}

interface GuestClaimLinkPanelProps {
  guest: GuestParticipant;
  link: ClaimLink;
  canShare: boolean;
  qrOpen: boolean;
  setQrOpen: Dispatch<SetStateAction<boolean>>;
  onWhatsApp: () => void;
  onShare: () => void;
  onCopy: () => void;
}

export function GuestClaimLinkPanel({
  guest,
  link,
  canShare,
  qrOpen,
  setQrOpen,
  onWhatsApp,
  onShare,
  onCopy,
}: GuestClaimLinkPanelProps) {
  const { claimUrl, expiresAt, canReplace, working, confirming, setConfirming, issue, revoke } = link;
  return claimUrl ? (
    <div className="grid gap-2">
      {qrOpen && <GuestClaimQr guestName={guest.displayName} claimUrl={claimUrl} />}
      <Button
        type="button"
        variant="default"
        className="w-full font-medium"
        onClick={onWhatsApp}
      >
        <MessageCircle className="size-4" />
        Enviar no WhatsApp
      </Button>
      {canShare && (
        <Button
          type="button"
          variant="outline"
          className="w-full"
          onClick={onShare}
        >
          <Share2 className="size-4" />
          Compartilhar
        </Button>
      )}
      <Button
        type="button"
        variant="outline"
        className="w-full"
        onClick={onCopy}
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
  );
}
