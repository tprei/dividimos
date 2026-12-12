"use client";

import { useRef } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type DeclineInvitationWarning = "outstanding" | "unavailable" | "settled";

export interface DeclineInvitationDialogProps {
  warning: DeclineInvitationWarning | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

const WARNING_TEXT: Record<DeclineInvitationWarning, string> = {
  outstanding: "Há um saldo em aberto. Você pode recusar mesmo assim.",
  unavailable: "Não deu para conferir se há saldo em aberto. Você pode recusar mesmo assim.",
  settled: "Você precisará de um novo convite para voltar.",
};

export function DeclineInvitationDialog({
  warning,
  busy,
  onCancel,
  onConfirm,
}: DeclineInvitationDialogProps) {
  const title = useRef<HTMLHeadingElement>(null);

  return (
    <Dialog open={warning !== null} dismissable={!busy} onOpenChange={(open) => { if (!open) onCancel(); }}>
      <DialogContent showCloseButton={false} initialFocus={title} aria-busy={busy}>
        <DialogHeader>
          <DialogTitle ref={title} tabIndex={-1}>Recusar convite?</DialogTitle>
          <DialogDescription className="leading-relaxed">
            {warning !== null && WARNING_TEXT[warning]}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="flex-col">
          <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={onCancel}>
            Cancelar
          </Button>
          <Button type="button" variant="destructive" className="min-h-11" disabled={busy} onClick={onConfirm}>
            {busy ? "Recusando…" : "Recusar convite"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
