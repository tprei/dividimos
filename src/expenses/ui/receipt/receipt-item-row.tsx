"use client";

import { Pencil } from "lucide-react";
import { amountProblem, isNameValid, type AmountProblem, type ReviewRow } from "@/expenses/domain/receipt-review";
import { ItemIcon } from "@/expenses/ui/item-icon";
import { QuantityPrice } from "@/expenses/ui/quantity-price";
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
import { formatExpenseQuantity, type ExpenseQuantity } from "@/shared/kernel/quantity";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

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

const connectorClass =
  "pointer-events-none absolute left-[1.5625rem] w-0.5 bg-muted-foreground/30 large-text:hidden";

const amountMessages: Record<AmountProblem, string> = {
  missing: "Informe o valor do item.",
  uneven: "Valor incompatível com a quantidade.",
};

export interface ReceiptItemRowProps {
  row: ReviewRow;
  index: number;
  showIcon: boolean;
  keepsChoiceColumn: boolean;
  open: boolean;
  showsProblems: boolean;
  splitMode: Omit<SplitModeToggleProps, "itemName"> | null;
  combination?: ReceiptLineCombination;
  onOpen: () => void;
  onClose: () => void;
  onNameChange: (name: string) => void;
  onQuantityChange: (quantity: number) => void;
  onAmountChange: (text: string) => void;
  onRemove: () => void;
}

export function ReceiptItemRow({
  row,
  index,
  showIcon,
  keepsChoiceColumn,
  open,
  showsProblems,
  splitMode,
  combination,
  onOpen,
  onClose,
  onNameChange,
  onQuantityChange,
  onAmountChange,
  onRemove,
}: ReceiptItemRowProps) {
  const { item, amountText } = row;
  const id = `receipt-item-${index}`;
  const itemLabel = item.description.trim() || "item";
  const amountIssue = showsProblems ? amountProblem(row) : null;
  const nameErrorId = showsProblems && !isNameValid(row) ? `${id}-name-error` : undefined;
  const amountErrorId = amountIssue === null ? undefined : `${id}-amount-error`;
  const modeMissing = splitMode?.missing ?? false;
  const action = combination?.action;
  const combined = combination?.kind === "combined";
  const showsUnits = item.quantity !== 1000 || combined;
  const linkAbove = showIcon && combination?.linkedFromPrevious;
  const linkBelow = showIcon && (combination?.linkedToNext || action !== undefined);
  const choice = splitMode && <SplitModeToggle itemName={itemLabel} {...splitMode} />;

  const problems = (nameErrorId || amountErrorId || modeMissing) && (
    <div className={cn("space-y-1 text-sm leading-5 text-destructive-text", !open && "px-4 pb-2")}>
      {nameErrorId && <p id={nameErrorId}>Informe o nome do item.</p>}
      {amountIssue && <p id={amountErrorId}>{amountMessages[amountIssue]}</p>}
      {modeMissing && <p className="text-right">Escolha como dividir.</p>}
    </div>
  );

  return (
    <div>
      {open ? (
        <ReceiptItemEditor
          id={id}
          name={item.description}
          itemLabel={itemLabel}
          amountText={amountText}
          quantity={item.quantity}
          unitPriceCents={amountProblem(row) === null ? item.unitPriceCents : null}
          nameErrorId={nameErrorId}
          amountErrorId={amountErrorId}
          splitMode={choice}
          problems={problems}
          onNameChange={onNameChange}
          onQuantityChange={onQuantityChange}
          onAmountChange={onAmountChange}
          onRemove={onRemove}
          onClose={onClose}
        />
      ) : (
        <>
          <div className="relative flex flex-wrap items-center">
            {linkAbove && (
              <span aria-hidden="true" className={cn(connectorClass, "top-0 bottom-[calc(50%+0.875rem)] rounded-b-full")} />
            )}
            {linkBelow && (
              <span aria-hidden="true" className={cn(connectorClass, "top-[calc(50%+0.875rem)] bottom-0 rounded-t-full")} />
            )}
            <button
              type="button"
              id={`${id}-edit`}
              aria-label={`Editar ${itemLabel}`}
              aria-describedby={[`${id}-price`, showsUnits && `${id}-units`, nameErrorId, amountErrorId]
                .filter(Boolean)
                .join(" ")}
              onClick={onOpen}
              className="flex min-h-13 min-w-0 flex-1 basis-33 items-center gap-2 py-2 pl-4 text-left outline-none motion-safe:transition-colors hover:bg-muted/40 active:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset"
            >
              {showIcon && <ItemIcon icon={item.icon} size="sm" className="large-text:hidden" />}
              <span
                className={cn(
                  "flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2",
                  keepsChoiceColumn
                    ? "@min-[20.5rem]:grid @min-[20.5rem]:grid-cols-[minmax(0,1fr)_auto] @min-[20.5rem]:items-center"
                    : "@min-[16rem]:grid @min-[16rem]:grid-cols-[minmax(0,1fr)_auto] @min-[16rem]:items-center",
                )}
              >
                <span
                  className={cn(
                    "basis-full text-base leading-5 font-semibold wrap-anywhere",
                    nameErrorId && "text-destructive-text",
                  )}
                >
                  {item.description.trim() || "Item sem nome"}
                </span>
                <span
                  id={`${id}-price`}
                  className={cn("row-span-2 text-sm leading-5", amountErrorId && "text-destructive-text")}
                >
                  <Money cents={item.totalCents} size="sm" />
                </span>
                {showsUnits && (
                  <span id={`${id}-units`} className="text-sm leading-5 text-muted-foreground tabular-nums">
                    {amountIssue === null ? (
                      <QuantityPrice quantity={item.quantity} unitPriceCents={item.unitPriceCents} />
                    ) : (
                      `${formatExpenseQuantity(item.quantity as ExpenseQuantity)}x`
                    )}
                  </span>
                )}
              </span>
              {!splitMode && (
                <span
                  aria-hidden="true"
                  className={cn("mr-1 flex w-11 shrink-0 justify-center", keepsChoiceColumn && "@min-[20.5rem]:ml-10")}
                >
                  <Pencil className="size-3.5 text-muted-foreground" />
                </span>
              )}
            </button>
            {choice && <div className="ml-auto px-1">{choice}</div>}
          </div>
          {problems}
        </>
      )}
      {combined && (
        <div className={cn("relative px-4 pb-1", showIcon && "pl-11 large-text:pl-4")}>
          {linkBelow && <span aria-hidden="true" className={cn(connectorClass, "inset-y-0")} />}
          <CombinedLinesDisclosure {...combination} id={`${id}-combined`} />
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
            <CombineLinesAction {...action} id={`${id}-combine`} />
          )}
        </div>
      )}
    </div>
  );
}
