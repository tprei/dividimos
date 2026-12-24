import { ChevronDown, Merge, Split } from "lucide-react";
import { useId, useState } from "react";
import { Money } from "@/shared/ui/money";
import { PillButton } from "@/shared/ui/pill-button";
import { formatExpenseQuantity, type ExpenseQuantity } from "@/shared/kernel/quantity";
import type { ReceiptItem } from "@/expenses/server/read-receipt";
import { cn } from "@/shared/ui/cn";

export interface CombinedLinesDisclosureProps {
  originalLines: readonly Pick<ReceiptItem, "description" | "quantity" | "unitPriceCents" | "totalCents">[];
  onSeparate: () => void;
  id?: string;
}

export function CombinedLinesDisclosure({ originalLines, onSeparate, id }: CombinedLinesDisclosureProps) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(false);

  return (
    <div>
      <button
        type="button"
        id={id}
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded((open) => !open)}
        className="-ml-1 flex min-h-11 items-center gap-1.5 rounded-xl px-1 text-left text-sm font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-foreground forced-colors:focus-visible:outline-2"
      >
        <Merge aria-hidden="true" className="size-4 shrink-0" strokeWidth={2.25} />
        <span>{originalLines.length} pedidos combinados</span>
        <ChevronDown
          aria-hidden="true"
          className={cn("size-4 shrink-0 transition-transform motion-reduce:transition-none", expanded && "rotate-180")}
        />
      </button>
      <div id={panelId} hidden={!expanded}>
        {expanded && (
          <>
            <ul aria-label="Pedidos na nota" className="space-y-1 text-sm text-muted-foreground tabular-nums">
              {originalLines.map((line, index) => (
                <li key={index} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3">
                  <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
                    <span className="[overflow-wrap:anywhere]">{line.description}</span>
                    <span className="whitespace-nowrap">
                      {formatExpenseQuantity(line.quantity as ExpenseQuantity)} ×{" "}
                      <Money cents={line.unitPriceCents} size="sm" className="font-normal tracking-normal" />
                    </span>
                  </div>
                  <Money cents={line.totalCents} size="sm" className="ml-auto font-normal tracking-normal" />
                </li>
              ))}
            </ul>
            <PillButton
              tone="outline"
              onClick={onSeparate}
              className="-ml-1 mt-1 focus-visible:[&>span]:ring-foreground forced-colors:focus-visible:rounded-full forced-colors:focus-visible:outline-2"
            >
              <Split aria-hidden="true" />
              Separar
            </PillButton>
          </>
        )}
      </div>
    </div>
  );
}
