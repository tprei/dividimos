"use client";

import type { BillPerson } from "@/expenses/domain/bill-people";
import { hasSeveralUnits, type ClaimMode } from "@/expenses/domain/claim-mode";
import { isItemIcon } from "@/expenses/domain/item-icons";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import { isAmountValid, isDateValid, isNameValid } from "@/expenses/domain/receipt-review";
import { ReceiptItemRow } from "@/expenses/ui/receipt/receipt-item-row";
import { ReceiptReviewActions } from "@/expenses/ui/receipt/receipt-review-actions";
import { ReceiptTotals } from "@/expenses/ui/receipt/receipt-totals";
import { useReceiptReview } from "@/expenses/ui/receipt/use-receipt-review";
import { SplitModeTag } from "@/expenses/ui/split-mode-tag";
import { DateField } from "@/shared/ui/date-field";
import { Input } from "@/shared/ui/input";
import { ScreenHeader } from "@/shared/ui/screen-header";

export interface ScannedItemsReviewProps {
  result: ScannedReceipt;
  participants: BillPerson[];
  initialOccurredOn?: string;
  onConfirm: (result: ScannedReceipt, occurredOn: string) => void;
  onShare: (
    result: ScannedReceipt,
    occurredOn: string,
    splitModes: readonly ClaimMode[],
  ) => void;
  sharePending?: boolean;
  shareError?: string | null;
  inGroup?: boolean;
  inConversation?: boolean;
  onCancel: () => void;
  onManageParticipants: () => void;
}

export function ScannedItemsReview({ result, initialOccurredOn, onCancel, ...actions }: ScannedItemsReviewProps) {
  const review = useReceiptReview(result, initialOccurredOn);
  const { rows, splitModes } = review;
  const showItemIcons = rows.some((row) => isItemIcon(row.item.icon));

  return (
    <div className="space-y-3">
      <ScreenHeader back onBack={onCancel} title="Recibo" />
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-x-2">
          <Input
            value={review.merchant}
            onChange={(event) => review.setMerchant(event.target.value)}
            aria-label="Nome do estabelecimento"
            placeholder="Nome do estabelecimento"
            className="h-11 min-w-0 flex-1 text-base font-bold fine-only:text-base"
          />
          <div className="shrink-0">
            <DateField label="Data do recibo" value={review.occurredOn} onChange={review.setOccurredOn} />
          </div>
          {!isDateValid(review.occurredOn) && (
            <p id="receipt-occurred-on-error" className="mt-2 w-full text-xs leading-4 text-destructive">
              Informe uma data válida.
            </p>
          )}
        </div>
        {review.needsModes && (
          <p className="px-1 text-body-compact leading-7 text-muted-foreground">
            Itens com mais de uma unidade: use{" "}
            <SplitModeTag mode="per_unit" size="sm" tinted className="align-[-0.2em] leading-6" /> pro que cada um pediu e{" "}
            <SplitModeTag mode="shared" size="sm" tinted className="align-[-0.2em] leading-6" /> pro que a turma dividiu.
          </p>
        )}
      </div>
      <div>
        <div className="overflow-hidden rounded-2xl border bg-card">
          {rows.length === 0 && (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              Nenhum item. Tente escanear novamente ou adicione manualmente.
            </p>
          )}
          <div className="divide-y divide-border/60">
            {rows.map((row, index) => (
              <ReceiptItemRow
                key={row.origin}
                item={row.item}
                showIcon={showItemIcons}
                index={index}
                amountText={row.amountText}
                amountInvalid={!isAmountValid(row)}
                nameInvalid={!isNameValid(row)}
                panelOpen={review.openIndex === index}
                onTogglePanel={review.toggleRow}
                onNameChange={review.changeName}
                onQuantityChange={review.changeQuantity}
                onAmountChange={review.changeAmount}
                onRemove={review.removeRow}
                combination={review.combinations[index]}
                splitMode={
                  hasSeveralUnits(row.item.quantity)
                    ? {
                        value: splitModes.modes[index],
                        pending: splitModes.phase === "waiting",
                        onChange: (mode) => splitModes.onModeChange(index, mode),
                      }
                    : null
                }
              />
            ))}
          </div>
          <div className="border-t border-dashed" />
          <ReceiptTotals receipt={result} review={review} />
        </div>
      </div>
      <ReceiptReviewActions review={review} {...actions} />
    </div>
  );
}
