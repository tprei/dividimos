import type { ClaimMode } from "@/expenses/domain/claim-mode";
import { SplitModeTag } from "@/expenses/ui/split-mode-tag";

const meanings: readonly { mode: ClaimMode; text: string }[] = [
  { mode: "per_unit", text: "Cada um pediu o seu" },
  { mode: "shared", text: "A turma dividiu" },
];

export function SplitModeLegend() {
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
    </div>
  );
}
