"use client";

import { Pencil } from "lucide-react";
import {
  CombineLinesAction,
  CombineLinesPrompt,
  type CombineLinesActionProps,
  type CombineLinesPromptProps,
} from "@/expenses/ui/receipt/combine-lines-prompt";
import {
  CombinedLinesDisclosure,
  type CombinedLinesDisclosureProps,
} from "@/expenses/ui/receipt/combined-lines-disclosure";
import { ReceiptItemEditor } from "@/expenses/ui/receipt/receipt-item-editor";
import { SplitModeToggle, type SplitModeToggleProps } from "@/expenses/ui/receipt/split-mode-toggle";
import { Money } from "@/shared/ui/money";
import { ItemIcon } from "@/expenses/ui/item-icon";
import { formatExpenseQuantity, type ExpenseQuantity } from "@/shared/kernel/quantity";
import type { ReceiptItem } from "@/expenses/domain/receipt";
import { cn } from "@/shared/ui/cn";

interface ReceiptLineGrouping {
  linkedFromPrevious?: boolean;
  linkedToNext?: boolean;
  action?:
    | ({ kind: "prompt" } & CombineLinesPromptProps)
    | ({ kind: "quiet" } & CombineLinesActionProps);
}

export type ReceiptLineCombination = ReceiptLineGrouping & (
  | { kind: "matching" }
  | ({ kind: "combined" } & CombinedLinesDisclosureProps)
);

const connectorClass = "pointer-events-none absolute left-[1.6875rem] w-0.5 bg-muted-foreground/30";

export interface ReceiptItemRowProps {
  item: ReceiptItem;
  showIcon: boolean;
  index: number;
  amountText: string;
  amountInvalid: boolean;
  nameInvalid: boolean;
  panelOpen: boolean;
  onTogglePanel: (index: number) => void;
  onNameChange: (index: number, value: string) => void;
  onQuantityChange: (index: number, quantityMilliunits: number) => void;
  onAmountChange: (index: number, value: string) => void;
  onRemove: (index: number) => void;
  splitMode: Omit<SplitModeToggleProps, "itemName"> | null;
  combination?: ReceiptLineCombination;
}

export function ReceiptItemRow({
  item,
  showIcon,
  index,
  amountText,
  amountInvalid,
  nameInvalid,
  panelOpen,
  onTogglePanel,
  onNameChange,
  onQuantityChange,
  onAmountChange,
  onRemove,
  splitMode,
  combination,
}: ReceiptItemRowProps) {
  const action = combination?.action;
  const linkAbove = showIcon && combination?.linkedFromPrevious;
  const linkBelow = showIcon && (combination?.linkedToNext || action !== undefined);
  const hasConnector = linkAbove || linkBelow;
  const itemLabel = item.description.trim() || "item";
  const quantityText = formatExpenseQuantity(item.quantity as ExpenseQuantity);
  const nameErrorId = `receipt-item-${index}-name-error`;
  const amountErrorId = `receipt-item-${index}-amount-error`;
  const invalid = nameInvalid || amountInvalid;
  const errorIds = [nameInvalid ? nameErrorId : null, amountInvalid ? amountErrorId : null]
    .filter((id): id is string => id !== null)
    .join(" ");
  const showQuantity = item.quantity !== 1000 || combination?.kind === "combined";
  const hasSecondLine = showQuantity || splitMode !== null;
  const quantityPrice = showQuantity && (
    <span className="flex flex-wrap items-baseline gap-x-1.5 text-sm text-muted-foreground tabular-nums">
      {!amountInvalid ? (
        <span>
          {quantityText} × <Money cents={item.unitPriceCents} className="text-sm font-normal tracking-normal" />
        </span>
      ) : (
        <span className="font-semibold">{quantityText}x</span>
      )}
    </span>
  );

  const rowControls = (
    <>
      <button
        type="button"
        id={`receipt-item-${index}-edit`}
        aria-label={`Editar ${itemLabel}`}
        aria-expanded={panelOpen}
        aria-describedby={invalid ? errorIds : undefined}
        onClick={() => onTogglePanel(index)}
        className={cn(
          "flex w-full items-center gap-3 px-4 text-left motion-safe:transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring",
          hasSecondLine ? "min-h-11 pt-2" : "min-h-11 py-2",
          panelOpen && "bg-muted/50",
        )}
      >
        {showIcon && <ItemIcon icon={item.icon} className={hasConnector ? "mt-1.5 self-start" : undefined} />}
        <span className="min-w-0 flex-1">
          <span
            className={cn(
              "block break-words text-base leading-5 font-semibold [overflow-wrap:anywhere]",
              nameInvalid && "text-destructive",
            )}
          >
            {item.description.trim() || "Item sem nome"}
          </span>
        </span>
        <Money
          cents={item.totalCents}
          className={cn("shrink-0 font-semibold", amountInvalid && "text-destructive")}
        />
        <Pencil className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
      {hasSecondLine && (
        <div
          className={cn(
            "flex flex-wrap items-center gap-x-1.5 px-4 pb-1",
            showIcon && "min-[360px]:pl-11 min-[390px]:pl-13",
          )}
        >
          {quantityPrice}
          {splitMode && (
            <div className="ml-auto">
              <SplitModeToggle itemName={itemLabel} {...splitMode} />
            </div>
          )}
        </div>
      )}
    </>
  );

  return (
    <div>
      {hasConnector ? (
        <div className="relative">
          {rowControls}
          {linkAbove && (
            <span aria-hidden="true" className={cn(connectorClass, "top-0 h-2.5 rounded-b-full")} />
          )}
          {linkBelow && (
            <span aria-hidden="true" className={cn(connectorClass, "top-11 bottom-0 rounded-t-full")} />
          )}
        </div>
      ) : rowControls}
      {invalid && (
        <div className="space-y-1 px-4 pb-2 text-xs text-destructive">
          {nameInvalid && <p id={nameErrorId}>Informe o nome do item.</p>}
          {amountInvalid && <p id={amountErrorId}>Valor incompatível com a quantidade.</p>}
        </div>
      )}
      {panelOpen && (
        <ReceiptItemEditor
          item={item}
          index={index}
          itemLabel={itemLabel}
          amountText={amountText}
          nameErrorId={nameInvalid ? nameErrorId : undefined}
          amountErrorId={amountInvalid ? amountErrorId : undefined}
          onTogglePanel={onTogglePanel}
          onNameChange={onNameChange}
          onQuantityChange={onQuantityChange}
          onAmountChange={onAmountChange}
          onRemove={onRemove}
        />
      )}
      {combination?.kind === "combined" && (
        <div className={cn("relative px-4 pb-2", showIcon && "pl-13")}>
          {linkBelow && (
            <span aria-hidden="true" className={cn(connectorClass, "inset-y-0")} />
          )}
          <CombinedLinesDisclosure {...combination} id={`receipt-item-${index}-combined`} />
        </div>
      )}
      {action && (
        <div className="relative">
          {showIcon && (
            <span aria-hidden="true" className={cn(connectorClass, "top-0 h-3 rounded-b-full")} />
          )}
          {action.kind === "prompt" ? (
            <CombineLinesPrompt {...action} />
          ) : (
            <CombineLinesAction {...action} id={`receipt-item-${index}-combine`} />
          )}
        </div>
      )}
    </div>
  );
}
