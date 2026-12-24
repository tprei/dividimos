import { TriangleAlert } from "lucide-react";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
import { SplitModeTag } from "@/expenses/ui/split-mode-tag";
import type { ScannedReceiptSplitModeReview } from "@/expenses/ui/wizard/use-split-mode-review";

const meanings: readonly { mode: ClaimMode; text: string }[] = [
  { mode: "per_unit", text: "Cada um pediu o seu" },
  { mode: "shared", text: "A turma dividiu" },
];

const announcements = {
  waiting: "Sugerindo como dividir cada item…",
  landed: "Sugerimos como dividir cada item.",
};

export interface SplitModeLegendProps {
  phase: ScannedReceiptSplitModeReview["phase"];
  unset: boolean;
}

export function SplitModeLegend({ phase, unset }: SplitModeLegendProps) {
  const failed = phase === "failed" && unset;
  return (
    <div className="border-b border-border bg-muted/40 px-4 py-2.5">
      <dl className="flex flex-wrap gap-2">
        {meanings.map(({ mode, text }) => (
          <div key={mode} className="min-w-0 flex-1 basis-28">
            <dt><SplitModeTag mode={mode} className="text-sm leading-5" /></dt>
            <dd className="text-xs leading-4 text-muted-foreground">{text}</dd>
          </div>
        ))}
      </dl>
      <div role="status">
        {failed && (
          <p className="mt-2 flex items-start gap-1.5 text-sm leading-5 text-foreground">
            <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning-text" />
            Não deu pra sugerir. Escolha em cada item.
          </p>
        )}
        {phase !== "failed" && <p className="sr-only">{announcements[phase]}</p>}
      </div>
    </div>
  );
}
