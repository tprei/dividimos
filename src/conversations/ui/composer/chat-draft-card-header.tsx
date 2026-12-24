import { CheckCircle2, Sparkles } from "lucide-react";
import { Chip } from "@/shared/ui/chip";
import type { TypedExpense } from "@/expenses/domain/parsed-expense";

type TypedExpenseConfidence = TypedExpense["confidence"];

const CONFIDENCE_CONFIG = {
  high: { label: "Alta confiança", tone: "success" },
  medium: { label: "Confiança média", tone: "warning" },
  low: { label: "Baixa confiança", tone: "danger" },
} as const;

interface ChatDraftCardHeaderProps {
  confidence: TypedExpenseConfidence;
  isConfirmed: boolean;
}

export function ChatDraftCardHeader({ confidence, isConfirmed }: ChatDraftCardHeaderProps) {
  const conf = CONFIDENCE_CONFIG[confidence];
  return (
    <div className="mb-3 flex items-start justify-between gap-2">
      <div className="flex items-center gap-2">
        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10">
          <Sparkles className="h-4 w-4 text-primary-text" />
        </div>
        <span className="text-xs font-medium text-muted-foreground">
          Conta sugerida
        </span>
      </div>
      {isConfirmed ? (
        <Chip tone="success" data-testid="confirmed-badge">
          <CheckCircle2 className="mr-1 h-3 w-3" />
          Confirmada
        </Chip>
      ) : (
        <Chip tone={conf.tone} data-testid="confidence-badge">
          {conf.label}
        </Chip>
      )}
    </div>
  );
}
