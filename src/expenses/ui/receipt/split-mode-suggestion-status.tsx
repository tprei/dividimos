import { Check, Frown, Sparkles } from "lucide-react";
import type { ScannedReceiptSplitModeReview } from "@/expenses/ui/wizard/use-split-mode-review";
import { cn } from "@/shared/ui/cn";

const suggestionStatus = {
  waiting: { text: "Sugerindo como dividir cada item…", Icon: Sparkles },
  landed: { text: "Sugerimos como dividir cada item.", Icon: Check },
  failed: { text: "Não consegui sugerir tipos de divisão, escolha manualmente por favor.", Icon: Frown },
};

export function SplitModeSuggestionStatus({
  phase,
  collapsed,
}: {
  phase: ScannedReceiptSplitModeReview["phase"];
  collapsed: boolean;
}) {
  const { text, Icon } = suggestionStatus[phase];
  return (
    <div
      role="status"
      className={cn(
        "grid motion-safe:transition-[grid-template-rows,opacity] motion-safe:duration-200",
        collapsed ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100",
      )}
    >
      <div aria-hidden={collapsed || undefined} className="min-h-0 overflow-hidden">
        <p className="flex items-start gap-2 pb-2 text-sm font-semibold text-muted-foreground">
          <Icon
            aria-hidden="true"
            className={cn("mt-0.5 size-4 shrink-0", phase !== "failed" && "text-primary-text")}
            strokeWidth={2.25}
          />
          {text}
        </p>
      </div>
    </div>
  );
}
