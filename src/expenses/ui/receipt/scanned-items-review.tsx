"use client";

import { Plus, TriangleAlert } from "lucide-react";
import { useRef } from "react";
import { hasSeveralUnits, type ClaimMode } from "@/expenses/domain/claim-mode";
import { isItemIcon } from "@/expenses/domain/item-icons";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import { BillTotals } from "@/expenses/ui/bill-totals";
import { ReceiptItemRow } from "@/expenses/ui/receipt/receipt-item-row";
import { ReceiptReviewActions } from "@/expenses/ui/receipt/receipt-review-actions";
import { ReceiptScreen } from "@/expenses/ui/receipt/receipt-screen";
import { SplitModeLegend } from "@/expenses/ui/receipt/split-mode-legend";
import { ADD_ITEM_ID, useReceiptReview, type ReceiptReview } from "@/expenses/ui/receipt/use-receipt-review";
import { formatBRL } from "@/shared/kernel/cents";
import { Button } from "@/shared/ui/button";
import { DateField } from "@/shared/ui/date-field";
import { Input } from "@/shared/ui/input";
import { SectionCard } from "@/shared/ui/section-card";
import { discardChoice, useConfirmation } from "@/shared/ui/use-confirmation";

export interface ScannedItemsReviewProps {
  result: ScannedReceipt;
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
}

export function ScannedItemsReview({ result, initialOccurredOn, onCancel, ...actions }: ScannedItemsReviewProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const review = useReceiptReview(result, initialOccurredOn, cardRef);
  const { confirm, confirmation } = useConfirmation();
  const { rows, totals } = review;

  const stopWaitingForRoom = () => review.setRoomAsked(false);

  async function leave() {
    stopWaitingForRoom();
    if (await confirm(discardChoice("Descartar esta nota?"))) onCancel();
  }

  return (
    <ReceiptScreen subtitle={rows.length === 1 ? "1 item" : `${rows.length} itens`} onBack={() => void leave()}>
      {confirmation}
      <div className="space-y-3">
        <div
          className="flex flex-wrap items-center gap-2"
          onClickCapture={stopWaitingForRoom}
          onChangeCapture={stopWaitingForRoom}
        >
          <Input
            value={review.merchant}
            onChange={(event) => review.setMerchant(event.target.value)}
            aria-label="Nome do estabelecimento"
            placeholder="Nome do estabelecimento"
            autoComplete="off"
            className="min-w-32 flex-1 font-semibold fine-only:text-base"
          />
          <div className="shrink-0">
            <DateField label="Data do recibo" value={review.occurredOn} onChange={review.setOccurredOn} />
          </div>
        </div>
        <SectionCard
          ref={cardRef}
          className="@container"
          onClickCapture={stopWaitingForRoom}
          onChangeCapture={stopWaitingForRoom}
        >
          {review.needsModes && (
            <SplitModeLegend phase={review.splitModes.phase} unset={review.chosenModes === null} />
          )}
          <ReviewRows receipt={result} review={review} />
          <Button
            id={ADD_ITEM_ID}
            type="button"
            variant="ghost"
            className="h-11 w-full rounded-none text-primary-text focus-visible:ring-inset"
            onClick={review.addRow}
          >
            <Plus aria-hidden="true" />
            Adicionar item
          </Button>
          <BillTotals
            subtotalCents={totals.subtotalCents}
            serviceFeeText={review.serviceFee}
            serviceFeeInvalid={totals.serviceFeeBasisPoints === null}
            serviceFeeCents={totals.serviceFeeCents}
            fixedFeesCents={result.fixedFeesCents}
            totalCents={totals.totalCents}
            onServiceFeeChange={review.setServiceFee}
            note={<TotalNote printedCents={result.totalCents} totals={totals} />}
            className="border-t border-border px-4"
          />
        </SectionCard>
        <ReceiptReviewActions review={review} {...actions} />
      </div>
    </ReceiptScreen>
  );
}

function ReviewRows({ receipt, review }: { receipt: ScannedReceipt; review: ReceiptReview }) {
  const { rows, splitModes, openIndex } = review;
  const showIcon = rows.some((row) => isItemIcon(row.item.icon));
  if (rows.length === 0) return null;
  return (
    <div className="divide-y divide-border border-b border-border">
      {rows.map((row, index) => {
        const open = openIndex === index;
        const beingAdded = open && row.origin >= receipt.items.length;
        const mode = splitModes.modes[index];
        return (
          <ReceiptItemRow
            key={row.origin}
            row={row}
            index={index}
            showIcon={showIcon}
            keepsChoiceColumn={review.needsModes}
            open={open}
            showsProblems={!beingAdded || review.problemsShown}
            splitMode={
              hasSeveralUnits(row.item.quantity)
                ? {
                    value: mode,
                    pending: splitModes.phase === "waiting",
                    missing: review.modesNeeded && mode === null,
                    onChange: (next) => splitModes.onModeChange(index, next),
                  }
                : null
            }
            combination={review.combinations[index]}
            onOpen={() => review.openRow(index)}
            onClose={review.closeRow}
            onNameChange={(name) => review.changeName(index, name)}
            onQuantityChange={(quantity) => review.changeQuantity(index, quantity)}
            onAmountChange={(text) => review.changeAmount(index, text)}
            onRemove={() => review.removeRow(index)}
          />
        );
      })}
    </div>
  );
}

function TotalNote({ printedCents, totals }: { printedCents: number; totals: ReceiptReview["totals"] }) {
  if (!totals.withinCap) {
    return (
      <p role="alert" className="py-1 leading-5 text-destructive-text">
        O total passa do limite de R$ 999.999,99.
      </p>
    );
  }
  if (printedCents <= 0 || printedCents === totals.totalCents) return null;
  return (
    <p className="flex items-start gap-1.5 py-1 leading-5 text-foreground">
      <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning-text" />
      <span className="text-balance">{`Na nota o total é ${formatBRL(printedCents)}. Confira os itens.`}</span>
    </p>
  );
}
