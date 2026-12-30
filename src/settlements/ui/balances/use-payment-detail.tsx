"use client";

import { useState, type JSX } from "react";
import { useConfirmationPreferences } from "@/expenses/ui/use-confirmation-preferences";
import { isSettlementParty } from "@/settlements/domain/settlement-policy";
import { SettlementDetailPopover } from "@/settlements/ui/balances/settlement-detail-popover";
import { useVoidSettlement } from "@/settlements/ui/balances/use-void-settlement";
import { VoidSettlementDialog } from "@/settlements/ui/balances/void-settlement-dialog";

export interface PaymentDetailInput {
  groupId: string;
  settlementId: string | null;
  meId: string;
  payer: { kind: "user" | "guest"; id: string } | null;
  toUserId: string | null;
  amountCents: number;
  /** An undone payment still opens, with nothing left to undo. */
  voided: boolean;
}

export interface PaymentDetail {
  open: (anchor: HTMLElement) => void;
  surfaces: JSX.Element | null;
}

/** Opens one payment beside the row that shows it, with the undo its two people can use. */
export function usePaymentDetail({
  groupId,
  settlementId,
  meId,
  payer,
  toUserId,
  amountCents,
  voided,
}: PaymentDetailInput): PaymentDetail {
  const { busy, confirmOpen, setConfirmOpen, undo } = useVoidSettlement({ groupId, settlementId });
  const [detailOpen, setDetailOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [preferences, updatePreferences] = useConfirmationPreferences(meId);
  const canUndo = !voided && isSettlementParty(meId, payer, toUserId);

  return {
    open: (element) => {
      setAnchor(element);
      setDetailOpen(true);
    },
    surfaces:
      settlementId === null ? null : (
        <>
          <SettlementDetailPopover
            settlementId={settlementId}
            groupId={groupId}
            open={detailOpen}
            onOpenChange={setDetailOpen}
            anchor={anchor}
            busy={busy}
            onUndo={
              canUndo
                ? () => {
                    if (preferences.confirmVoidSettlement) {
                      setDetailOpen(false);
                      setConfirmOpen(true);
                    } else {
                      void undo().then(() => setDetailOpen(false));
                    }
                  }
                : undefined
            }
          />
          {canUndo && (
            <VoidSettlementDialog
              open={confirmOpen}
              amountCents={amountCents}
              groupId={groupId}
              payerId={payer?.id ?? null}
              recipientId={toUserId}
              busy={busy}
              onCancel={() => setConfirmOpen(false)}
              onConfirm={() => void undo()}
              onSkipFutureConfirmations={() => updatePreferences({ confirmVoidSettlement: false })}
            />
          )}
        </>
      ),
  };
}
