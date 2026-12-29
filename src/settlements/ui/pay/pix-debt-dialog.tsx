"use client";

import dynamic from "next/dynamic";
import type { DebtRow } from "@/groups/domain/debts";
import { recordSettlement } from "@/settlements/application/save-payment";
import type { BillScope } from "@/settlements/domain/bill-payment";
import { ModalLoadingSkeleton } from "@/shared/ui/skeleton";

const PixQrModal = dynamic(
  () =>
    import("@/settlements/ui/pay/pix-qr-modal").then((m) => ({
      default: m.PixQrModal,
    })),
  { ssr: false, loading: () => <ModalLoadingSkeleton /> },
);

export interface PixDebtDialogProps {
  debt: Pick<DebtRow, "groupId" | "counterpartyId" | "counterpartyAvatarUrl">;
  mode: "pay" | "collect";
  meId: string;
  counterpartyName: string;
  bill?: BillScope;
  held?: boolean;
  resume?: { cents?: number };
  onClose: () => void;
}

export function PixDebtDialog({ debt, mode, meId, counterpartyName, bill, held, resume, onClose }: PixDebtDialogProps) {
  const paying = mode === "pay";
  const payerId = paying ? meId : debt.counterpartyId;
  const receiverId = paying ? debt.counterpartyId : meId;

  return (
    <PixQrModal
      open
      onClose={onClose}
      recipientName={counterpartyName}
      counterpartyId={debt.counterpartyId}
      counterpartyAvatarUrl={debt.counterpartyAvatarUrl}
      recipientUserId={receiverId}
      groupId={debt.groupId}
      mode={mode}
      bill={bill}
      held={held}
      resume={resume}
      onMarkPaid={async (amountCents, operationId) => {
        await recordSettlement({
          groupId: debt.groupId,
          operationId,
          from: { kind: "user", id: payerId },
          toUserId: receiverId,
          amountCents,
          billId: bill?.expenseId,
        });
      }}
    />
  );
}
