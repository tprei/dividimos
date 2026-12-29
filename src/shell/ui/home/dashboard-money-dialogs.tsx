"use client";

import dynamic from "next/dynamic";
import type { Me } from "@/people/domain/person";
import { copiedBillScope } from "@/settlements/domain/copied-pix";
import { CounterpartyDialog } from "@/settlements/ui/balances/counterparty-dialog";
import { GuestSettlementSheet } from "@/settlements/ui/pay/guest-settlement-sheet";
import { PixDebtDialog } from "@/settlements/ui/pay/pix-debt-dialog";
import { PixKeyDialog } from "@/settlements/ui/pix-key/pix-key-dialog";
import { ModalLoadingSkeleton } from "@/shared/ui/skeleton";
import type { DashboardMoneyDialogsState } from "@/shell/ui/home/use-dashboard-money-dialogs";
import { useAppStore } from "@/store/app-store";

const QuickChargeModal = dynamic(
  () =>
    import("@/settlements/ui/charge/quick-charge-modal").then((m) => ({
      default: m.QuickChargeModal,
    })),
  { ssr: false, loading: () => <ModalLoadingSkeleton /> }
);

type Props = {
  me: Me;
  names: Map<string, string>;
  money: DashboardMoneyDialogsState;
  nudgeStates: Record<string, "sending" | "sent">;
  onNudge: (groupId: string, counterpartyId: string) => Promise<void>;
  onChargeConfirmed: (() => void) | undefined;
};

export function DashboardMoneyDialogs({
  me,
  names,
  money,
  nudgeStates,
  onNudge,
  onChargeConfirmed,
}: Props) {
  const {
    selectedDebt,
    debtAnchor,
    setSelectedDebt,
    openPay,
    openCollect,
    pixTarget,
    setPixTarget,
    guestReceipt,
    setGuestReceipt,
    quickChargeOpen,
    setQuickChargeOpen,
    quickChargeAnchor,
    missingKeyOpen,
    setMissingKeyOpen,
  } = money;
  const payments = useAppStore((state) => (pixTarget ? state.groups[pixTarget.debt.groupId]?.payments : undefined));

  return (
    <>
      {selectedDebt && (
        <CounterpartyDialog
          row={selectedDebt}
          displayName={names.get(selectedDebt.counterpartyId)}
          meId={me.id}
          open
          onClose={() => setSelectedDebt(null)}
          anchor={debtAnchor}
          onPay={openPay}
          onCollect={openCollect}
          onReceiveGuest={() => setGuestReceipt({
            groupId: selectedDebt.groupId,
            creditorId: me.id,
            id: selectedDebt.counterpartyId,
            name: names.get(selectedDebt.counterpartyId) ?? selectedDebt.counterpartyName,
          })}
          nudgeState={
            nudgeStates[
              `${selectedDebt.groupId}:${selectedDebt.counterpartyId}`
            ] ?? "idle"
          }
          onNudge={(row) => {
            void onNudge(row.groupId, row.counterpartyId);
          }}
        />
      )}

      {quickChargeOpen && (
        <QuickChargeModal
          onClose={() => setQuickChargeOpen(false)}
          onChargeConfirmed={onChargeConfirmed}
          anchor={quickChargeAnchor}
        />
      )}

      <PixKeyDialog
        open={missingKeyOpen}
        onOpenChange={setMissingKeyOpen}
        me={me}
        description="Pra receber, você precisa de uma chave Pix."
        onSaved={() => setQuickChargeOpen(true)}
      />

      {pixTarget && !pixTarget.debt.counterpartyDeparted && (
        <PixDebtDialog
          debt={pixTarget.debt}
          mode={pixTarget.mode}
          meId={me.id}
          counterpartyName={names.get(pixTarget.debt.counterpartyId) ?? pixTarget.debt.counterpartyName}
          resume={pixTarget.resume}
          bill={pixTarget.copied && copiedBillScope(pixTarget.copied, me.id, payments)}
          onClose={() => setPixTarget(null)}
        />
      )}
      {guestReceipt && (
        <GuestSettlementSheet
          groupId={guestReceipt.groupId}
          creditorId={guestReceipt.creditorId}
          guest={guestReceipt}
          onClose={() => setGuestReceipt((current) => current === guestReceipt ? null : current)}
        />
      )}
    </>
  );
}
