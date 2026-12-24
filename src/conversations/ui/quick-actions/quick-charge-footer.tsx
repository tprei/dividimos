import { Pencil } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";

interface QuickChargeFooterProps {
  isConfirming: boolean;
  isConfirmed: boolean;
  isDisabled: boolean;
  isLocked: boolean;
  payerIsSelf: boolean;
  onConfirm: () => void;
  onEdit: () => void;
}

export function QuickChargeFooter({
  isConfirming,
  isConfirmed,
  isDisabled,
  isLocked,
  payerIsSelf,
  onConfirm,
  onEdit,
}: QuickChargeFooterProps) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        size="sm"
        className="flex-1"
        onClick={onEdit}
        disabled={isLocked}
        data-testid="quick-charge-edit"
      >
        <Pencil className="mr-1.5 h-3.5 w-3.5" />
        Mais opções
      </Button>
      <Button
        size="sm"
        className={cn(
          "flex-1 rounded-lg transition-colors",
          isConfirmed && "bg-success text-success-foreground hover:bg-success/90",
        )}
        onClick={onConfirm}
        disabled={isDisabled}
        pending={isConfirming}
        pendingLabel="Enviando…"
        done={isConfirmed}
        doneLabel={payerIsSelf ? "Cobrado!" : "Registrado!"}
        data-testid="quick-charge-confirm"
      >
        {payerIsSelf ? "Cobrar" : "Registrar"}
      </Button>
    </div>
  );
}
