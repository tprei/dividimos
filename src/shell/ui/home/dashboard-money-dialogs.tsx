"use client";

import { QrCode } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { CounterpartyDialog } from "@/settlements/ui/balances/counterparty-dialog";
import { GuestSettlementSheet } from "@/settlements/ui/pay/guest-settlement-sheet";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/shared/ui/dialog";
import { ModalLoadingSkeleton } from "@/shared/ui/skeleton";
import type { DashboardMoneyDialogsState } from "@/shell/ui/home/use-dashboard-money-dialogs";

const PixQrModal = dynamic(
  () =>
    import("@/settlements/ui/pay/pix-qr-modal").then((m) => ({
      default: m.PixQrModal,
    })),
  { ssr: false, loading: () => <ModalLoadingSkeleton /> }
);

const QuickChargeModal = dynamic(
  () =>
    import("@/settlements/ui/charge/quick-charge-modal").then((m) => ({
      default: m.QuickChargeModal,
    })),
  { ssr: false, loading: () => <ModalLoadingSkeleton /> }
);

type Props = {
  meId: string;
  names: Map<string, string>;
  money: DashboardMoneyDialogsState;
  nudgeStates: Record<string, "sending" | "sent">;
  onNudge: (groupId: string, counterpartyId: string) => Promise<void>;
  onChargeConfirmed: (() => void) | undefined;
};

export function DashboardMoneyDialogs({
  meId,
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
    handleMarkPaid,
    guestReceipt,
    setGuestReceipt,
    quickChargeOpen,
    setQuickChargeOpen,
    quickChargeAnchor,
    missingKeyOpen,
    setMissingKeyOpen,
  } = money;

  return (
    <>
      {selectedDebt && (
        <CounterpartyDialog
          row={selectedDebt}
          displayName={names.get(selectedDebt.counterpartyId)}
          meId={meId}
          open
          onClose={() => setSelectedDebt(null)}
          anchor={debtAnchor}
          onPay={openPay}
          onCollect={openCollect}
          onReceiveGuest={() => setGuestReceipt({
            groupId: selectedDebt.groupId,
            creditorId: meId,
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
          open
          onClose={() => setQuickChargeOpen(false)}
          onChargeConfirmed={onChargeConfirmed}
          anchor={quickChargeAnchor}
        />
      )}

      <Dialog open={missingKeyOpen} onOpenChange={setMissingKeyOpen}>
        <DialogContent className="rounded-xl bg-card p-6 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary-text">
            <QrCode className="size-6" />
          </div>
          <div className="space-y-1">
            <DialogTitle className="text-base font-bold">
              Pra receber, você precisa de uma chave Pix.
            </DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              Leva um minuto, e só quem recebe precisa dela.
            </DialogDescription>
          </div>
          <div className="space-y-2">
            <Link
              href="/app/profile"
              className="flex min-h-11 w-full items-center justify-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground"
            >
              Cadastrar agora
            </Link>
          </div>
        </DialogContent>
      </Dialog>

      {pixTarget && !pixTarget.debt.counterpartyDeparted && (
        <PixQrModal
          open
          onClose={() => setPixTarget(null)}
          recipientName={names.get(pixTarget.debt.counterpartyId) ?? pixTarget.debt.counterpartyName}
          counterpartyId={pixTarget.debt.counterpartyId}
          counterpartyAvatarUrl={pixTarget.debt.counterpartyAvatarUrl}
          recipientUserId={
            pixTarget.mode === "pay" ? pixTarget.debt.counterpartyId : meId
          }
          groupId={pixTarget.debt.groupId}
          mode={pixTarget.mode}
          resume={pixTarget.resume}
          onMarkPaid={handleMarkPaid}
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
