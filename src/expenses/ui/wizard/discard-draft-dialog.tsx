"use client";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Button } from "@/shared/ui/button";
import { draftContents, itemCountText } from "@/expenses/domain/draft-content";
import { formatBRL } from "@/shared/kernel/cents";

export type DiscardDraftMode =
  "type-switch" | "saved-edit" | "voice" | "banner-discard" | "pending-discard" | "new-bill";

export interface DiscardDraftDialogProps {
  open: boolean;
  draftTitle: string;
  itemCount: number;
  totalCents: number;
  mode: DiscardDraftMode;
  onDiscard: () => void;
  onKeep: () => void;
}

interface DiscardQuestion {
  title: string;
  body: string;
  keep: string;
  discard: string;
}

function discardQuestion(
  mode: DiscardDraftMode,
  { draftTitle, itemCount, totalCents }: Pick<DiscardDraftDialogProps, "draftTitle" | "itemCount" | "totalCents">,
): DiscardQuestion {
  const contents = draftContents({ itemCount, totalCents });
  const detail = contents ? ` (${contents})` : "";
  const answers = { keep: "Manter rascunho", discard: "Descartar rascunho" };
  switch (mode) {
    case "saved-edit":
      return {
        ...answers,
        title: `Descartar a edição de «${draftTitle}»?`,
        body: "A conta já registrada continua como está. Só some o que você mudou e ainda não salvou.",
      };
    case "voice":
      return {
        ...answers,
        title: "Substituir a conta em rascunho?",
        body: `A gravação entra no lugar de «${draftTitle}»${detail}. Não dá pra desfazer.`,
      };
    case "new-bill":
      return {
        ...answers,
        title: "Começar outra conta?",
        body: `Isso apaga «${draftTitle}»${detail} do rascunho. Não dá pra desfazer.`,
      };
    case "banner-discard":
      return {
        ...answers,
        title: "Descartar o rascunho?",
        body: `Se descartar, você perde o que já preencheu${detail}. Não dá pra desfazer.`,
      };
    case "pending-discard":
      return {
        title: "Descartar a conta pendente?",
        body: "Essa conta pode já ter sido salva. Confira em Contas antes de criar de novo.",
        keep: "Continuar tentando",
        discard: "Descartar mesmo assim",
      };
    case "type-switch":
      return {
        title: "Trocar os itens por um valor só?",
        body: `${itemCountText(itemCount)} ${itemCount === 1 ? "sai" : "saem"} da conta e fica só o total de ${formatBRL(totalCents)}.`,
        keep: "Manter itens",
        discard: "Trocar",
      };
  }
}

export function DiscardDraftDialog({
  open,
  draftTitle,
  itemCount,
  totalCents,
  mode,
  onDiscard,
  onKeep,
}: DiscardDraftDialogProps) {
  const { title, body, keep, discard } = discardQuestion(mode, { draftTitle, itemCount, totalCents });

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onKeep();
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogHeader className="text-left space-y-2">
          <DialogTitle className="text-lg font-bold wrap-break-word">{title}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground wrap-break-word">{body}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2 pt-2">
          <Button autoFocus variant="outline" className="w-full rounded-lg" onClick={onKeep}>
            {keep}
          </Button>
          <Button variant="destructive" className="w-full rounded-lg" onClick={onDiscard}>
            {discard}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
