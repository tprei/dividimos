import { Button } from "@/shared/ui/button";
import { formatBRL } from "@/shared/kernel/cents";
import { PendingOperationNotice } from "./pending-operation";

interface GroupPaymentFooterProps {
  guest: boolean;
  showPending: boolean;
  isConfirming: boolean;
  amountCents: number;
  isDisabled: boolean;
  onConfirm: () => void;
  onLeavePending: () => void;
}

export function GroupPaymentFooter({
  guest,
  showPending,
  isConfirming,
  amountCents,
  isDisabled,
  onConfirm,
  onLeavePending,
}: GroupPaymentFooterProps) {
  return (
    <div className="shrink-0 px-4 pt-2 pb-4">
      <PendingOperationNotice
        show={showPending && isConfirming}
        body={guest
          ? "A conexão está demorando. Se o pagamento tiver sido registrado, ele aparece no grupo. Sair agora não duplica nada."
          : "A conexão está demorando. Se o pagamento tiver sido registrado, ele aparece aqui na conversa. Sair agora não duplica nada."}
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
            Registrar
            {amountCents > 0 && (
              <span className="tabular-nums" data-testid="group-payment-preview">
                {formatBRL(amountCents)}
              </span>
        )}
      </Button>
    </div>
  );
}
