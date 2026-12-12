"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { formatBRL } from "@/lib/currency";

export type DiscardDraftMode = "type-switch" | "voice" | "banner-discard" | "pending-discard";

export interface DiscardDraftDialogProps {
  open: boolean;
  draftTitle: string;
  itemCount: number;
  totalCents: number;
  mode: DiscardDraftMode;
  isItemized?: boolean;
  onDiscard: () => void;
  onKeep: () => void;
}

export function DiscardDraftDialog({
  open,
  draftTitle,
  itemCount,
  totalCents,
  mode,
  isItemized,
  onDiscard,
  onKeep,
}: DiscardDraftDialogProps) {
  const itemized = isItemized ?? itemCount > 0;
  const itemsLabel = itemized
    ? itemCount === 1
      ? "1 item"
      : `${itemCount} itens`
    : null;
  const detail = [itemsLabel, formatBRL(totalCents)].filter(Boolean).join(", ");

  const title =
    mode === "type-switch"
      ? `Descartar a conta «${draftTitle}» em rascunho?`
      : mode === "voice"
        ? "Substituir a conta em rascunho?"
        : mode === "pending-discard"
          ? "Descartar a conta pendente?"
          : "Descartar o rascunho?";

  let body: string;
  if (mode === "voice") {
    body = `Gravar por voz vai substituir «${draftTitle}»${detail ? ` (${detail})` : ""}. O rascunho atual será descartado.`;
  } else if (mode === "banner-discard") {
    body = `Se descartar, você perde o que já preencheu${detail ? ` (${detail})` : ""}. Não dá pra desfazer.`;
  } else if (mode === "pending-discard") {
    body = "Essa conta pode já ter sido salva. Confira em Contas antes de criar de novo.";
  } else if (itemized) {
    body = `Trocar o tipo de conta apaga ${itemsLabel} (${formatBRL(totalCents)}) do rascunho. O rascunho atual será descartado.`;
  } else {
    body = `Trocar o tipo de conta apaga o valor de ${formatBRL(totalCents)} e quem divide do rascunho. O rascunho atual será descartado.`;
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onKeep(); }}>
      <DialogContent
        showCloseButton={false}

      >
        <DialogHeader className="text-left space-y-2">
          <DialogTitle className="text-lg font-bold">
            {title}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {body}
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 pt-2">
          <Button
            autoFocus
            variant="outline"
            className="w-full rounded-lg min-h-11"
            onClick={onKeep}
          >
            {mode === "pending-discard" ? "Continuar tentando" : "Manter rascunho"}
          </Button>
          <Button
            variant="destructive"
            className="w-full rounded-lg min-h-11"
            onClick={onDiscard}
          >
            {mode === "pending-discard" ? "Descartar mesmo assim" : "Descartar rascunho"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
