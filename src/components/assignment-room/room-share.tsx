"use client";

import { Check, Copy, QrCode as QrCodeIcon, RefreshCw, Share2 } from "lucide-react";
import { useState } from "react";
import { RoomActivity } from "@/components/assignment-room/room-activity";
import { QrCode } from "@/components/shared/qr-code";
import { Button } from "@/components/ui/button";
import { useClientOnly } from "@/hooks/use-client-only";
import { haptics } from "@/hooks/use-haptics";
import { copyText } from "@/lib/platform/clipboard";
import { isShareSupported, shareLink } from "@/lib/platform/share";
import type {
  AssignmentRoomActivity,
  AssignmentRoomItem,
  AssignmentRoomParticipant,
} from "@/types/assignment-room";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

interface RoomShareProps {
  url: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rotating: boolean;
  rotationDisabled: boolean;
  errorMessage: string | null;
  onRotate: () => void;
  latestActivity?: AssignmentRoomActivity | null;
  participants?: AssignmentRoomParticipant[];
  items?: AssignmentRoomItem[];
  connected?: boolean;
}

export function RoomShare({
  url,
  open,
  onOpenChange,
  rotating,
  rotationDisabled,
  errorMessage,
  onRotate,
  latestActivity = null,
  participants = [],
  items = [],
  connected = false,
}: RoomShareProps) {
  // Feedback is remembered against the invite it belongs to, so a rotated
  // link or a reopened dialog drops stale "copiado" and share failures without an
  // effect writing state back on every render.
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [copyFailedUrl, setCopyFailedUrl] = useState<string | null>(null);
  const [sharedUrl, setSharedUrl] = useState<string | null>(null);
  const [shareFailedUrl, setShareFailedUrl] = useState<string | null>(null);

  const copied = open && url !== null && copiedUrl === url;
  const copyFailed = open && url !== null && copyFailedUrl === url;
  const shareFailed = open && url !== null && shareFailedUrl === url;
  const canShare = useClientOnly(isShareSupported);

  async function handleCopy() {
    if (!url) return;
    if (await copyText(url)) {
      haptics.success();
      setCopiedUrl(url);
      setCopyFailedUrl(null);
    } else {
      haptics.error();
      setCopiedUrl(null);
      setCopyFailedUrl(url);
    }
  }

  async function handleShare() {
    if (!url || !canShare) return;
    const outcome = await shareLink({ title: "Dividimos", url });
    if (outcome === "shared") {
      haptics.success();
      setSharedUrl(url);
      setShareFailedUrl(null);
    } else if (outcome === "unsupported") {
      setSharedUrl(null);
      setShareFailedUrl(url);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger
        render={<Button type="button" variant="ghost" className="min-w-11 px-0 sm:px-3" />}
      >
        <QrCodeIcon className="size-4" aria-hidden="true" />
        <span className="sr-only sm:not-sr-only">Convidar</span>
      </DialogTrigger>
      <DialogContent showCloseButton={!url}>
        <DialogHeader className="gap-1">
          <DialogTitle>Sala de itens</DialogTitle>
          <DialogDescription>Cada pessoa marca o que consumiu</DialogDescription>
        </DialogHeader>

        {url && (
          <div className="space-y-3">
            <div className="flex min-h-64 items-center justify-center rounded-2xl border bg-paper p-4">
              <QrCode
                value={rotating ? null : url}
                label="QR code do convite"
                className="w-60"
              />
            </div>
          </div>
        )}

        {url === null && (
          <p className="text-sm text-muted-foreground">
            Gere um convite pra mostrar o QR.
          </p>
        )}

        {errorMessage && (
          <p role="alert" className="text-sm text-destructive-text">
            {errorMessage}
          </p>
        )}

        {shareFailed && (
          <p role="alert" className="text-sm text-destructive-text">
            Não foi possível compartilhar.
          </p>
        )}

        {copyFailed && (
          <p role="alert" className="text-sm text-destructive-text">
            Não foi possível copiar. Tente novamente.
          </p>
        )}
        <RoomActivity
          activity={latestActivity}
          participants={participants}
          items={items}
          connected={connected}
        />

        <div className="space-y-2">
          <div className="flex gap-2">
            {canShare && (
              <Button
                type="button"
                variant="outline"
                className="min-h-12 min-w-0 flex-1 gap-2 motion-reduce:transform-none motion-reduce:transition-none"
                disabled={!url || rotating}
                onClick={handleShare}
              >
                {sharedUrl === url ? <Check className="size-4" aria-hidden="true" /> : <Share2 className="size-4" aria-hidden="true" />}
                Compartilhar
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              className="min-h-12 min-w-0 flex-1 gap-2 motion-reduce:transform-none motion-reduce:transition-none"
              disabled={!url || rotating}
              onClick={handleCopy}
            >
              {copied ? <Check className="size-4" aria-hidden="true" /> : <Copy className="size-4" aria-hidden="true" />}
              {copied ? "Link copiado" : "Copiar link"}
            </Button>
          </div>
          {url ? (
            <Button
              type="button"
              className="min-h-12 w-full font-semibold motion-reduce:transform-none motion-reduce:transition-none"
              onClick={() => onOpenChange(false)}
            >
              Entrar na sala
            </Button>
          ) : (
            <Button
              type="button"
              className="min-h-12 w-full font-semibold motion-reduce:transform-none motion-reduce:transition-none"
              disabled={rotationDisabled}
              pending={rotating}
              pendingLabel="Gerando convite…"
              onClick={onRotate}
            >
              Gerar convite
            </Button>
          )}
          {url && (
            <Button
              type="button"
              variant="ghost"
              className="w-full text-xs text-muted-foreground motion-reduce:transform-none motion-reduce:transition-none"
              disabled={rotationDisabled}
              pending={rotating}
              pendingLabel="Gerando convite…"
              onClick={onRotate}
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              Gerar novo link
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
