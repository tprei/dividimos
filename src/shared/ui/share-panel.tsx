"use client";

import { Check, Copy, Link2, Link2Off, RefreshCw, Share2 } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import toast from "react-hot-toast";
import { copyText } from "@/shared/device/clipboard";
import { haptics } from "@/shared/device/haptics";
import { isShareSupported, shareLink } from "@/shared/device/share";
import { useClientOnly } from "@/shared/device/use-client-only";
import { Button } from "@/shared/ui/button";
import { DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { QrCard } from "@/shared/ui/qr-card";
import { useConfirmation } from "@/shared/ui/use-confirmation";

const WHATSAPP_GLYPH =
  "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z";

export type ShareLinkState =
  | { status: "ready"; url: string; replacing?: boolean; disabling?: boolean }
  | { status: "loading" }
  | { status: "missing"; note?: string; creating: boolean; disabled?: boolean; onCreate?: () => void };

interface ShareActionsProps {
  url: string | null;
  message: string;
  onWhatsApp: (link: { message: string; url: string }) => void;
}

function ShareActions({ url, message, onWhatsApp }: ShareActionsProps) {
  const canShare = useClientOnly(isShareSupported);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const copied = url !== null && copiedUrl === url;

  async function copy() {
    if (url === null) return;
    if (await copyText(url)) {
      haptics.success();
      setCopiedUrl(url);
      toast.success("Link copiado");
    } else {
      haptics.error();
      toast.error("Não deu pra copiar o link. Tente de novo.");
    }
  }

  async function share() {
    if (url === null) return;
    const outcome = await shareLink({ title: "Dividimos", text: message, url });
    if (outcome === "shared") haptics.success();
    if (outcome === "unsupported") {
      haptics.error();
      toast.error("Não deu pra compartilhar. Tente copiar o link.");
    }
  }

  return (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        size="icon"
        variant="outline"
        className="grow"
        aria-label={copied ? "Link copiado" : "Copiar link"}
        disabled={url === null}
        onClick={() => void copy()}
      >
        {copied ? <Check className="size-5" aria-hidden="true" /> : <Copy className="size-5" aria-hidden="true" />}
      </Button>
      {canShare && (
        <Button
          type="button"
          size="icon"
          variant="outline"
          className="grow"
          aria-label="Compartilhar"
          disabled={url === null}
          onClick={() => void share()}
        >
          <Share2 className="size-5" aria-hidden="true" />
        </Button>
      )}
      <Button
        type="button"
        variant="whatsapp"
        className="h-auto min-h-11 max-w-full shrink grow-999 gap-1.5 px-2 leading-tight whitespace-normal @xs:text-base"
        disabled={url === null}
        onClick={() => {
          if (url === null) return;
          haptics.tap();
          onWhatsApp({ message, url });
        }}
      >
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className="size-5">
          <path d={WHATSAPP_GLYPH} />
        </svg>
        Mandar no WhatsApp
      </Button>
    </div>
  );
}

export interface ShareLinkControlsProps {
  onReplace?: () => void;
  replacing?: boolean;
  onDisable?: () => void;
  disabling?: boolean;
  disabled?: boolean;
}

export function ShareLinkControls({
  onReplace,
  replacing = false,
  onDisable,
  disabling = false,
  disabled = false,
}: ShareLinkControlsProps) {
  const { confirm, confirmation } = useConfirmation();
  const locked = disabled || replacing || disabling;

  const replace = async () => {
    const confirmed = await confirm({
      title: "Trocar o link?",
      description: "O link atual para de funcionar.",
      confirmLabel: "Trocar link",
    });
    if (confirmed) onReplace?.();
  };

  const disable = async () => {
    const confirmed = await confirm({
      title: "Desativar o link?",
      description: "O link atual para de funcionar.",
      confirmLabel: "Desativar link",
    });
    if (confirmed) onDisable?.();
  };

  return (
    <div className="-mb-2 flex flex-wrap justify-center gap-x-2">
      {onReplace && (
        <Button
          type="button"
          variant="ghost"
          className="text-muted-foreground"
          disabled={locked}
          pending={replacing}
          pendingLabel="Gerando…"
          onClick={() => void replace()}
        >
          <RefreshCw aria-hidden="true" />
          Novo link
        </Button>
      )}
      {onDisable && (
        <Button
          type="button"
          variant="ghost"
          className="text-muted-foreground"
          disabled={locked}
          pending={disabling}
          pendingLabel="Desativando…"
          onClick={() => void disable()}
        >
          <Link2Off aria-hidden="true" />
          Desativar link
        </Button>
      )}
      {confirmation}
    </div>
  );
}

export interface SharePanelProps {
  link: ShareLinkState;
  codeLabel: string;
  face: ReactNode;
  name: string;
  detail: ReactNode;
  message: string;
  onWhatsApp: (link: { message: string; url: string }) => void;
  /** Another way in, on the same card as the code. */
  alternative?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
}

export function SharePanel({
  link,
  codeLabel,
  face,
  name,
  detail,
  message,
  onWhatsApp,
  alternative,
  children,
  footer,
}: SharePanelProps) {
  const url = link.status === "ready" && !link.replacing && !link.disabling ? link.url : null;
  let blank: string | undefined;
  if (link.status === "missing" && !link.creating) blank = link.note ?? "";
  if (link.status === "ready" && link.disabling) blank = "Desativando o link…";

  return (
    <div className="grid gap-3 compact:sm:grid-cols-[15.5rem_minmax(0,1fr)]">
      <QrCard
        value={url}
        label={codeLabel}
        face={face}
        title={name}
        detail={detail}
        blank={blank}
        alternative={alternative}
      />
      <div className="@container flex min-w-0 flex-col gap-3">
        {link.status !== "missing" && <ShareActions url={url} message={message} onWhatsApp={onWhatsApp} />}
        {link.status === "missing" && link.onCreate && (
          <Button
            type="button"
            className="w-full text-base"
            disabled={link.disabled}
            pending={link.creating}
            pendingLabel="Gerando link…"
            onClick={link.onCreate}
          >
            <Link2 aria-hidden="true" />
            Gerar link
          </Button>
        )}
        {children}
        {footer && <div className="mt-auto">{footer}</div>}
      </div>
    </div>
  );
}

export function ShareDialogContent({ title, children }: { title: string; children: ReactNode }) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  return (
    <DialogContent
      initialFocus={titleRef}
      className="bg-linear-to-b from-whatsapp/14 via-whatsapp/4 to-transparent compact:sm:max-w-2xl"
    >
      <DialogHeader className="-mt-2 min-h-11 justify-center">
        <DialogTitle ref={titleRef} tabIndex={-1} className="wrap-break-word outline-none">
          {title}
        </DialogTitle>
      </DialogHeader>
      {children}
    </DialogContent>
  );
}
