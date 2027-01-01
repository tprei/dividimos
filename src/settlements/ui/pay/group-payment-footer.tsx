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
  onConfirm: () => void;
  onLeavePending: () => void;
}

export function GroupPaymentFooter({
  inConversation,
  showPending,
  isConfirming,
  amountCents,
  isDisabled,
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
    </div>
  );
}
