"use client";

import type { DebtAfter } from "@/settlements/domain/debts-after";
import { DebtsAfter } from "@/settlements/ui/pay/debts-after";
import {
  beyondReceivedOf,
  correctionTitle,
  TOO_MANY_PAYMENTS,
  type RefundLine,
} from "@/settlements/ui/pay/guest-refund-copy";
import { RefundSums } from "@/settlements/ui/pay/refund-sums";
import { ConfirmationDialog } from "@/shared/ui/confirmation-dialog";

export interface GuestCorrectionDialogProps {
  open: boolean;
  viewerId: string;
  /** Short name of anyone but the viewer. */
  nameOf: (personId: string) => string;
  lines: readonly RefundLine[];
  /** Members who will owe the viewer once the bill is saved. */
  debtsAfter: readonly DebtAfter[];
  /** The refunds take more payments than one write corrects. */
  tooMany: boolean;
  pending: boolean;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Says what the viewer gives back to guests who already paid, and who will owe the viewer, before a bill changes. */
export function GuestCorrectionDialog({
  open,
  viewerId,
  nameOf,
  lines,
  debtsAfter,
  tooMany,
  pending,
  error,
  onConfirm,
  onCancel,
}: GuestCorrectionDialogProps) {
  return (
    <ConfirmationDialog
      open={open}
      title={correctionTitle(lines)}
      confirmLabel="Salvar"
      description={tooMany ? TOO_MANY_PAYMENTS : undefined}
      confirmDisabled={tooMany}
      tone="default"
      pending={pending}
      pendingLabel="Salvando…"
      error={error}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <RefundSums lines={lines} showsPaid={lines.length > 1} />
      {(debtsAfter.length > 0 || beyondReceivedOf(lines) > 0) && (
        <DebtsAfter heading="Depois de salvar" debts={debtsAfter} viewerId={viewerId} nameOf={nameOf} />
      )}
    </ConfirmationDialog>
  );
}
