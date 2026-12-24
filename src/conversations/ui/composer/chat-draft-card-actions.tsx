import { Check, Pencil } from "lucide-react";
import { Button } from "@/shared/ui/button";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";

interface ChatDraftCardActionsProps {
  result: TypedExpense;
  onConfirm: (result: TypedExpense) => void;
  onEdit: (result: TypedExpense) => void;
  onDiscard?: () => void;
  isConfirming: boolean;
  isConfirmed: boolean;
  isLocked: boolean;
}

export function ChatDraftCardActions({
  result,
  onConfirm,
  onEdit,
  onDiscard,
  isConfirming,
  isConfirmed,
  isLocked,
}: ChatDraftCardActionsProps) {
  const isDisabled = isConfirming || isConfirmed;
  const hasAmount = result.amountCents > 0;
  const hasUndeterminedAllocations =
    result.splitType === "custom" && result.allocations.length !== 2;
  return (
    <div className="mt-4 flex gap-2">
      {onDiscard && <Button variant="ghost" size="sm" disabled={isLocked} onClick={onDiscard}>Descartar</Button>}
      <Button
        variant="outline"
        size="sm"
        className="flex-1"
        onClick={() => onEdit(result)}
        disabled={isLocked}
        data-testid="draft-edit-button"
      >
        <Pencil className="mr-1.5 h-3.5 w-3.5" />
        Editar
      </Button>
      <Button
        size="sm"
        className="flex-1"
        onClick={() => onConfirm(result)}
        disabled={
          isDisabled ||
          (!hasAmount && result.expenseType === "single_amount") ||
          hasUndeterminedAllocations
        }
        pending={isConfirming}
        pendingLabel="Confirmando…"
        data-testid="draft-confirm-button"
      >
        <Check className="mr-1.5 h-3.5 w-3.5" />
        Confirmar
      </Button>
    </div>
  );
}
