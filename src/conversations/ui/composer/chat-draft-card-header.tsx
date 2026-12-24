import { CheckCircle2, Sparkles } from "lucide-react";
import { Chip } from "@/shared/ui/chip";

export function ChatDraftCardHeader({ isConfirmed }: { isConfirmed: boolean }) {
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
      {isConfirmed && (
        <Chip tone="success" data-testid="confirmed-badge">
          <CheckCircle2 className="mr-1 h-3 w-3" />
          Confirmada
        </Chip>
      )}
    </div>
  );
}
