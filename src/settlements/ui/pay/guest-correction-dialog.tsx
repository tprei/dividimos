"use client";

import type { JSX } from "react";
import { namesInLine } from "@/people/domain/display-name";
import type { GuestRefund } from "@/settlements/domain/guest-refund";
import { refundSentence, type RefundNames } from "@/settlements/ui/pay/guest-refund-copy";
import { haptics } from "@/shared/device/haptics";
import { ConfirmationDialog } from "@/shared/ui/confirmation-dialog";

export interface GuestCorrectionDialogProps extends RefundNames {
  open: boolean;
  /** Guests who already paid more than the changed bill leaves them owing. */
  refunds: readonly GuestRefund[];
  correcting: boolean;
  /** Why the last try stopped. */
  error: string | null;
  onCorrect: () => void;
  onCancel: () => void;
}

/** Asks before a change that leaves a guest with money to get back, and corrects what they paid along with it. */
export function GuestCorrectionDialog({
  open, refunds, viewerId, nameOf, correcting, error, onCorrect, onCancel,
}: GuestCorrectionDialogProps): JSX.Element {
  const forOthers = refunds.filter(({ correction }) => correction === null);
  const locked = forOthers.length > 0;
  const shown = locked ? forOthers : refunds;
  return (
    <ConfirmationDialog
      open={open}
      tone="default"
      title={`${namesInLine(shown.map(({ guestId }) => nameOf(guestId)))} já ${shown.length > 1 ? "pagaram" : "pagou"} mais que isso`}
      description={
        <div className="space-y-1.5">
          {shown.map((refund) => (
            <p key={refund.guestId}>{refundSentence(refund, "Com essa mudança", { viewerId, nameOf })}</p>
          ))}
        </div>
      }
      confirmLabel="Corrigir e salvar"
      confirmDisabled={locked}
      cancelLabel={locked ? "Fechar" : undefined}
      pending={correcting}
      pendingLabel="Corrigindo…"
      error={error}
      onConfirm={() => {
        haptics.impact();
        onCorrect();
      }}
      onCancel={onCancel}
    />
  );
}
