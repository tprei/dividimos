import {
  PendingOperationNotice,
  UNKNOWN_OUTCOME_MESSAGE,
} from "@/settlements/ui/pay/pending-operation";
import type { QuickChargeStatus } from "@/conversations/ui/quick-actions/quick-charge-sheet";

interface QuickChargeNoticesProps {
  status: QuickChargeStatus;
  errorMessage: string | undefined;
  isUnknown: boolean;
  showPending: boolean;
  onLeavePending: () => void;
}

export function QuickChargeNotices({
  status,
  errorMessage,
  isUnknown,
  showPending,
  onLeavePending,
}: QuickChargeNoticesProps) {
  return (
    <>
      {status === "error" && errorMessage && (
        <div
          className="mb-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive-text"
          data-testid="quick-charge-error"
        >
          {errorMessage}
        </div>
      )}
      {isUnknown && (
        <div
          role="status"
          className="mb-3 rounded-xl border border-border bg-muted/50 p-3 text-xs text-muted-foreground"
          data-testid="quick-charge-unknown"
        >
          {UNKNOWN_OUTCOME_MESSAGE}
        </div>
      )}

      <PendingOperationNotice
        show={showPending && status === "confirming"}
        body="A conexão está demorando. Se a cobrança tiver sido registrada, ela aparece aqui na conversa. Sair agora não duplica nada."
        onLeave={onLeavePending}
        testId="quick-charge-pending"
      />
    </>
  );
}
