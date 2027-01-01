"use client";

import {
  correctionTitle,
  hasOwnReturn,
  TOO_MANY_PAYMENTS,
  type RefundLine,
} from "@/settlements/ui/pay/guest-refund-copy";
import { RefundSums } from "@/settlements/ui/pay/refund-sums";
import { ConfirmationDialog } from "@/shared/ui/confirmation-dialog";

/** When somebody else also has to give money back, each corrects their own part and the bill waits. */
export const CORRECT_MINE = "Corrigir minha parte";
export const CORRECTING_MINE = "Corrigindo…";

export interface GuestCorrectionDialogProps {
  open: boolean;
  lines: readonly RefundLine[];
  /** Short name of somebody else who has to give money back. The bill waits for them. */
  waitsFor?: string;
  /** The viewer's part takes more payments than one write corrects. */
  tooMany: boolean;
  pending: boolean;
  error: string | null;
  onConfirm: () => void;
  /** Opens the conversation with who the bill waits for, once the viewer has nothing to give back. */
  onTalk: () => void;
  onCancel: () => void;
}

/** Says what a guest already paid and who gives part of it back, before a bill changes. */
export function GuestCorrectionDialog({
  open,
  lines,
  waitsFor,
  tooMany,
  pending,
  error,
  onConfirm,
  onTalk,
  onCancel,
}: GuestCorrectionDialogProps) {
  const title = correctionTitle(lines);
  const sums = <RefundSums lines={lines} showsPaid={lines.length > 1} />;
  if (waitsFor !== undefined && !hasOwnReturn(lines)) {
    return (
      <ConfirmationDialog
        open={open}
        title={title}
        confirmLabel={`Falar com ${waitsFor}`}
        cancelLabel="Fechar"
        tone="default"
        onConfirm={onTalk}
        onCancel={onCancel}
      >
        {sums}
      </ConfirmationDialog>
    );
  }
  return (
    <ConfirmationDialog
      open={open}
      title={title}
      confirmLabel={waitsFor === undefined ? "Salvar" : CORRECT_MINE}
      description={tooMany ? TOO_MANY_PAYMENTS : undefined}
      confirmDisabled={tooMany}
      tone="default"
      pending={pending}
      pendingLabel={waitsFor === undefined ? "Salvando…" : CORRECTING_MINE}
      error={error}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      {sums}
    </ConfirmationDialog>
  );
}
