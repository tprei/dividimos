import { formatBRL } from "@/shared/kernel/cents";
import { Button } from "@/shared/ui/button";
import { PendingOperationNotice } from "./pending-operation";

interface GroupPaymentFooterProps {
  /** The payment being registered shows in the conversation behind the sheet. */
  inConversation: boolean;
  showPending: boolean;
  isConfirming: boolean;
  amountCents: number;
  isDisabled: boolean;
  /** Null when the form takes no changes, so going past the debt cannot be offered. */
  overpayLabel: string | null;
  onToggleOverpaying: () => void;
  onConfirm: () => void;
  onLeavePending: () => void;
}

export function GroupPaymentFooter({
  inConversation,
  showPending,
  isConfirming,
  amountCents,
  isDisabled,
  overpayLabel,
  onToggleOverpaying,
  onConfirm,
  onLeavePending,
}: GroupPaymentFooterProps) {
  return (
    <div className="shrink-0 px-4 pt-1 pb-4">
      <PendingOperationNotice
        show={showPending && isConfirming}
        body={
          inConversation
            ? "A conexão está demorando. Se o pagamento tiver sido registrado, ele aparece aqui na conversa. Sair agora não duplica nada."
            : "A conexão está demorando. Se o pagamento tiver sido registrado, ele aparece no grupo. Sair agora não duplica nada."
        }
        onLeave={onLeavePending}
        testId="group-payment-pending"
      />
      <Button
        className="min-h-12 w-full rounded-xl text-base"
        onClick={onConfirm}
        disabled={isDisabled}
        pending={isConfirming}
        pendingLabel="Registrando…"
        data-testid="group-payment-confirm"
      >
        {amountCents > 0 ? `Registrar ${formatBRL(amountCents)}` : "Registrar"}
      </Button>
      {overpayLabel !== null && (
        <Button
          variant="ghost"
          className="mt-1 -mb-2 w-full text-muted-foreground"
          onClick={onToggleOverpaying}
          data-testid="group-payment-overpay-toggle"
        >
          {overpayLabel}
        </Button>
      )}
    </div>
  );
}
