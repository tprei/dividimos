"use client";

import { Check, DoorOpen, Frown, Sparkles, Users } from "lucide-react";
import { useEffect, useState } from "react";
import { useBackHandler } from "@/hooks/use-back-handler";
import type { ItemDivisionParticipant } from "@/components/bill/item-division-editor";
import { ReceiptItemRow, type ReceiptLineCombination } from "@/components/bill/receipt/receipt-item-row";
import { AvatarStack } from "@/components/shared/avatar-stack";
import { Money } from "@/components/shared/money";
import { ScreenHeader } from "@/components/shared/screen-header";
import { SplitModeTag } from "@/components/shared/split-mode-tag";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Input } from "@/components/ui/input";
import { MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS } from "@/expenses/domain/captured-expense";
import { parseExpenseCentsText, parseServiceFeeBasisPointsText } from "@/shared/kernel/decimal-text";
import { computeServiceFeeCents, formatServiceFeeBasisPoints } from "@/shared/kernel/service-fee";
import { parseServiceFeeBasisPoints } from "@/shared/kernel/service-fee";
import { MAX_EXPENSE_CENTS } from "@/lib/currency";
import { centsText } from "@/lib/item-division";
import { isItemIcon } from "@/lib/item-icons";
import {
  MAX_EXPENSE_QUANTITY_MILLIUNITS,
  parseExpenseQuantity,
  unitPriceCentsForLineTotal,
} from "@/lib/expense-quantity";
import { todayIsoDate } from "@/app/app/bill/new/use-wizard-submit";
import {
  type ScannedReceiptSplitModeReview,
  useSplitModeReview,
} from "@/app/app/bill/new/use-split-mode-review";
import { combineReceiptLines, findCombinableLines, replaceLinesByOrigin } from "@/lib/receipt-combine";
import type { ReceiptItem, ReceiptOcrResult } from "@/lib/receipt-ocr";
import { cn } from "@/lib/utils";
import type { AssignmentItemSplitMode } from "@/types/assignment-room";

function quantityToMilliunits(raw: number): number {
  const parsed = parseExpenseQuantity(raw);
  return parsed.ok ? (parsed.value as number) : 1000;
}

function completeSplitModes(
  modes: readonly (AssignmentItemSplitMode | null)[],
): AssignmentItemSplitMode[] | null {
  const complete: AssignmentItemSplitMode[] = [];
  for (const mode of modes) {
    if (mode === null) return null;
    complete.push(mode);
  }
  return complete;
}

function unitPriceForTotal(item: ReceiptItem, totalCents: number): number | null {
  return unitPriceCentsForLineTotal(item.quantity, totalCents);
}

function amountCentsForText(text: string): number | null {
  const parsed = parseExpenseCentsText(text, {
    format: "plain_decimal",
    zeroPolicy: "positive",
  });
  return parsed.ok ? (parsed.value as number) : null;
}

function isDescriptionValid(description: string): boolean {
  const trimmed = description.trim();
  return (
    trimmed.length > 0 &&
    Array.from(trimmed).length <= MAX_EXPENSE_SOURCE_ITEM_DESCRIPTION_CODE_POINTS
  );
}

function isOccurredOnValid(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().startsWith(value);
}

function isAmountValid(item: ReceiptItem, text: string): boolean {
  const amount = amountCentsForText(text);
  return amount !== null && unitPriceForTotal(item, amount) !== null;
}

function roomShareCaption(inGroup: boolean, inConversation: boolean): string {
  if (inConversation) return "A conversa recebe um aviso e cada um escolhe o que consumiu.";
  if (inGroup) return "O grupo recebe um aviso e cada pessoa escolhe o que consumiu.";
  return "Cada pessoa entra pelo QR ou link e escolhe o que consumiu.";
}

const suggestionStatus = {
  waiting: { text: "Sugerindo como dividir cada item…", Icon: Sparkles },
  landed: { text: "Sugerimos como dividir cada item.", Icon: Check },
  failed: { text: "Não consegui sugerir tipos de divisão, escolha manualmente por favor.", Icon: Frown },
};

function SplitModeSuggestionStatus({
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

type ReviewRow = {
  origin: number;
  item: ReceiptItem;
  amountText: string;
  members: readonly ReviewRow[];
};

function combinedRow(rows: readonly ReviewRow[]): ReviewRow {
  const [first] = rows;
  const item = combineReceiptLines(rows.map((row) => row.item));
  return {
    origin: first.origin,
    item,
    amountText: centsText(item.totalCents),
    members: rows
      .flatMap((row) => (row.members.length > 0 ? row.members : [row]))
      .sort((left, right) => left.origin - right.origin),
  };
}

export interface ScannedItemsReviewProps {
  result: ReceiptOcrResult;
  participants: ItemDivisionParticipant[];
  initialOccurredOn?: string;
  onConfirm: (result: ReceiptOcrResult, occurredOn: string) => void;
  onShare: (
    result: ReceiptOcrResult,
    occurredOn: string,
    splitModes: readonly AssignmentItemSplitMode[],
  ) => void;
  sharePending?: boolean;
  shareError?: string | null;
  inGroup?: boolean;
  inConversation?: boolean;
  onCancel: () => void;
  onManageParticipants: () => void;
}

export function ScannedItemsReview({
  result,
  participants,
  initialOccurredOn,
  onConfirm,
  onShare,
  onCancel,
  onManageParticipants,
  sharePending = false,
  shareError,
  inGroup = false,
  inConversation = false,
}: ScannedItemsReviewProps) {
  const [rows, setRows] = useState<ReviewRow[]>(() =>
    result.items.map((item, origin) => ({
      origin,
      item: { ...item, quantity: quantityToMilliunits(item.quantity) },
      amountText: centsText(item.totalCents),
      members: [],
    })),
  );
  const items = rows.map((row) => row.item);
  const splitModeReview = useSplitModeReview(items);
  const [combineAnswered, setCombineAnswered] = useState(false);
  const [merchant, setMerchant] = useState(result.merchant ?? "");
  const [occurredOn, setOccurredOn] = useState(initialOccurredOn || todayIsoDate);
  const [serviceFee, setServiceFee] = useState(() => {
    const parsed = parseServiceFeeBasisPoints(result.serviceFeeBasisPoints);
    return parsed.ok ? formatServiceFeeBasisPoints(parsed.value).replace("%", "") : "0";
  });
  const [panel, setPanel] = useState<{ index: number } | null>(null);
  useBackHandler(panel !== null, () => setPanel(null));
  const [focusRequest, setFocusRequest] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (focusRequest === null) {
      return;
    }
    document.getElementById(focusRequest.id)?.focus();
  }, [focusRequest]);

  const subtotalCents = items.reduce((sum, item) => sum + item.totalCents, 0);
  const serviceFeeResult = parseServiceFeeBasisPointsText(serviceFee || "0");
  const serviceFeeCentsResult = serviceFeeResult.ok
    ? computeServiceFeeCents(subtotalCents, serviceFeeResult.value)
    : null;
  const serviceFeeCents = serviceFeeCentsResult?.ok ? serviceFeeCentsResult.value : 0;
  const totalCents = subtotalCents + serviceFeeCents + result.fixedFeesCents;
  const amountsValid = rows.every((row) => isAmountValid(row.item, row.amountText));
  const descriptionsValid = items.every((item) => isDescriptionValid(item.description));
  const totalWithinCap = totalCents <= (MAX_EXPENSE_CENTS as number);
  const receiptValid =
    items.length > 0 &&
    amountsValid &&
    descriptionsValid &&
    totalWithinCap &&
    isOccurredOnValid(occurredOn) &&
    serviceFeeResult.ok &&
    serviceFeeCentsResult?.ok === true;
  const roomShareBlocked = !inGroup && participants.length > 1;
  const splitModes = completeSplitModes(splitModeReview.modes);
  const allModesSet = splitModes !== null;
  const modesPending = splitModeReview.phase === "waiting";
  const canShare = receiptValid && !roomShareBlocked && !sharePending && allModesSet && !modesPending;
  const canConfirm = participants.length >= 2 && receiptValid;

  const handleNameChange = (index: number, value: string) => {
    setRows((current) =>
      current.map((row, rowIndex) =>
        rowIndex === index ? { ...row, item: { ...row.item, description: value } } : row,
      ),
    );
  };

  const handleAmountChange = (index: number, text: string) => {
    const total = amountCentsForText(text);
    setRows((current) =>
      current.map((row, rowIndex) => {
        if (rowIndex !== index) return row;
        const unitPriceCents = total === null ? null : unitPriceForTotal(row.item, total);
        if (total === null || unitPriceCents === null) return { ...row, amountText: text };
        return {
          ...row,
          amountText: text,
          item: { ...row.item, totalCents: total, unitPriceCents },
        };
      }),
    );
  };

  const handleQuantityChange = (index: number, quantityMilliunits: number) => {
    if (quantityMilliunits <= 0 || quantityMilliunits > MAX_EXPENSE_QUANTITY_MILLIUNITS) return;
    setRows((current) =>
      current.map((row, rowIndex) => {
        if (rowIndex !== index) return row;
        const total = amountCentsForText(row.amountText) ?? row.item.totalCents;
        const unitPriceCents = unitPriceCentsForLineTotal(quantityMilliunits, total);
        if (unitPriceCents === null) {
          return { ...row, item: { ...row.item, quantity: quantityMilliunits } };
        }
        return {
          ...row,
          item: { ...row.item, quantity: quantityMilliunits, unitPriceCents, totalCents: total },
        };
      }),
    );
  };

  const handleRemoveItem = (index: number) => {
    setRows((current) => current.filter((_, rowIndex) => rowIndex !== index));
    splitModeReview.onRemoveLine(index);
    setPanel(null);
  };

  const combineGroup = (indexes: readonly number[]) => {
    setRows((current) =>
      replaceLinesByOrigin(current, indexes, [
        combinedRow(indexes.map((index) => current[index])),
      ]),
    );
    splitModeReview.onCombineLines(indexes);
    setCombineAnswered(true);
    setPanel(null);
    setFocusRequest({ id: `receipt-item-${indexes[0]}-combined` });
  };

  const separateRow = (index: number) => {
    setRows((current) => replaceLinesByOrigin(current, [index], current[index].members));
    splitModeReview.onSeparateLine(index);
    setPanel(null);
    setFocusRequest({ id: `receipt-item-${index}-edit` });
  };

  const togglePanel = (index: number) => {
    setPanel((current) => (current?.index === index ? null : { index }));
  };

  const normalizedReceipt = (): {
    result: ReceiptOcrResult;
    occurredOn: string;
  } | null => {
    if (!receiptValid || !serviceFeeResult.ok) return null;
    return {
      result: {
        ...result,
        merchant: merchant.trim() || null,
        items,
        serviceFeeBasisPoints: serviceFeeResult.value,
        totalCents,
      },
      occurredOn,
    };
  };
  const handleContinue = () => {
    if (sharePending) return;
    const normalized = normalizedReceipt();
    if (!normalized || !canConfirm) return;
    onConfirm(normalized.result, normalized.occurredOn);
  };

  const handleShare = () => {
    if (splitModes === null || !canShare) return;
    const normalized = normalizedReceipt();
    if (!normalized) return;
    onShare(normalized.result, normalized.occurredOn, splitModes);
  };

  const combinableGroups = findCombinableLines(items).map((group) => ({
    indexes: group.indexes,
    count: group.indexes.reduce((sum, member) => sum + Math.max(rows[member].members.length, 1), 0),
  }));
  const groupIndexByRow = new Map<number, number>();
  combinableGroups.forEach((group, groupIndex) => {
    for (const index of group.indexes) groupIndexByRow.set(index, groupIndex);
  });
  const actionAt = (index: number): ReceiptLineCombination["action"] => {
    const groupIndex = groupIndexByRow.get(index);
    if (groupIndex === undefined) return undefined;
    const group = combinableGroups[groupIndex];
    const actionIndex = group.indexes.findLast((member) => rows[member].members.length === 0);
    if (index !== actionIndex) return undefined;
    if (combineAnswered || groupIndex > 0) {
      return { kind: "quiet", count: group.count, onCombine: () => combineGroup(group.indexes) };
    }
    return {
      kind: "prompt",
      count: group.count,
      onCombine: () => combineGroup(group.indexes),
      onKeepSeparate: () => {
        setCombineAnswered(true);
        setFocusRequest({ id: `receipt-item-${index}-combine` });
      },
    };
  };
  const combinationAt = (index: number): ReceiptLineCombination | undefined => {
    const row = rows[index];
    const groupIndex = groupIndexByRow.get(index);
    const grouping = {
      linkedFromPrevious: groupIndex !== undefined && groupIndexByRow.get(index - 1) === groupIndex,
      linkedToNext: groupIndex !== undefined && groupIndexByRow.get(index + 1) === groupIndex,
      action: actionAt(index),
    };
    if (row.members.length > 0) {
      return {
        ...grouping,
        kind: "combined",
        originalLines: row.members.map((member) => member.item),
        onSeparate: () => separateRow(index),
      };
    }
    if (groupIndex === undefined) return undefined;
    return { ...grouping, kind: "matching" };
  };

  const showItemIcons = items.some((item) => isItemIcon(item.icon));
  const receiptDetails = (
    <div className="flex flex-wrap items-center gap-x-2">
      <Input
        value={merchant}
        onChange={(event) => setMerchant(event.target.value)}
        aria-label="Nome do estabelecimento"
        placeholder="Nome do estabelecimento"
        className={cn(
          "h-11 text-base font-bold",
          "min-w-0 flex-1 fine-only:text-base",
        )}
      />
      <div className="shrink-0">
        <DateField label="Data do recibo" value={occurredOn} onChange={setOccurredOn} />
      </div>
      {!isOccurredOnValid(occurredOn) && (
        <p id="receipt-occurred-on-error" className="mt-2 w-full text-xs leading-4 text-destructive">
          Informe uma data válida.
        </p>
      )}
    </div>
  );

  return (
    <div className="space-y-3">
      <ScreenHeader back onBack={onCancel} title="Recibo" />
      <div className="space-y-2">
        {receiptDetails}
        {items.length > 0 && (
          <p className="px-1 text-body-compact leading-7 text-muted-foreground">
            Use <SplitModeTag mode="per_unit" size="sm" tinted className="align-[-0.2em] leading-6" /> pro que cada um pediu e{" "}
            <SplitModeTag mode="shared" size="sm" tinted className="align-[-0.2em] leading-6" /> pro que a turma dividiu.
          </p>
        )}
      </div>
      <div>
        <div className="overflow-hidden rounded-2xl border bg-card">
          {items.length === 0 && (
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
                amountInvalid={!isAmountValid(row.item, row.amountText)}
                nameInvalid={!isDescriptionValid(row.item.description)}
                panelOpen={panel?.index === index}
                onTogglePanel={togglePanel}
                onNameChange={handleNameChange}
                onQuantityChange={handleQuantityChange}
                onAmountChange={handleAmountChange}
                onRemove={handleRemoveItem}
                combination={combinationAt(index)}
                splitMode={{
                  value: splitModeReview.modes[index],
                  pending: modesPending,
                  onChange: (mode) => splitModeReview.onModeChange(index, mode),
                }}
              />
            ))}
          </div>
          <div className="border-t border-dashed" />
          <div className={cn("space-y-1 bg-muted/20 px-4", "py-1")}>
            <div className={cn("flex items-baseline justify-between gap-3", "py-0.5")}>
              <span className="text-sm leading-5 text-muted-foreground">Subtotal</span>
              <Money cents={subtotalCents} className="text-sm" />
            </div>
            <div className="flex min-h-11 items-center gap-2">
              <label htmlFor="receipt-service-fee" className="min-w-0 flex-1 text-sm leading-5 text-muted-foreground">
                Taxa de serviço
              </label>
              <div className="flex h-11 shrink-0 items-center gap-1 rounded-lg border border-input bg-card px-2 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
                <Input
                  id="receipt-service-fee"
                  value={serviceFee}
                  onChange={(event) =>
                    setServiceFee(event.target.value.replace(/[^\d,.]/g, ""))
                  }
                  inputMode="decimal"
                  aria-label="Taxa de serviço (%)"
                  aria-invalid={!serviceFeeResult.ok}
                  aria-describedby={!serviceFeeResult.ok ? "receipt-service-fee-error" : undefined}
                  className="-my-px w-16 border-0 bg-transparent p-0 text-right tabular-nums shadow-none focus-visible:ring-0"
                />
                <span aria-hidden="true" className="text-sm text-muted-foreground">%</span>
              </div>
              <Money cents={serviceFeeCents} className="min-w-16 shrink-0 text-right text-sm" />
            </div>
            {!serviceFeeResult.ok && (
              <p id="receipt-service-fee-error" className="pb-2 text-xs leading-4 text-destructive">
                Taxa de serviço inválida.
              </p>
            )}
            {result.fixedFeesCents > 0 && (
              <div className="flex min-h-14 items-baseline justify-between gap-3 py-2">
                <span className="text-sm leading-5 text-muted-foreground">
                  Taxa impressa na nota
                </span>
                <Money cents={result.fixedFeesCents} className="text-base font-bold" />
              </div>
            )}
            {result.totalCents > 0 && result.totalCents !== totalCents && (
              <p className="pb-2 text-xs leading-4 text-muted-foreground">
                Na nota o total impresso é{" "}
                <Money cents={result.totalCents} className="text-xs" />. Confira os itens antes de continuar.
              </p>
            )}
            {!totalWithinCap && (
              <p className="pb-2 text-xs leading-4 text-destructive">
                O total excede o limite permitido.
              </p>
            )}
          </div>
        </div>
      </div>
      <footer>
        <SplitModeSuggestionStatus
          phase={splitModeReview.phase}
          collapsed={
            items.length === 0 ||
            (splitModeReview.phase === "landed" && splitModeReview.landedStatusCollapsed) ||
            (splitModeReview.phase === "failed" && allModesSet)
          }
        />
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <div>
              <p className="text-xs text-muted-foreground">Total</p>
              <Money cents={totalCents} className="text-xl font-bold" />
            </div>
            <Button
              className={cn(
                "text-base font-bold",
                "min-h-11 max-[359px]:w-full",
              )}
              onClick={handleShare}
              disabled={!canShare}
              pending={sharePending}
              pendingLabel="Criando sala…"
              aria-describedby={
                [roomShareBlocked && "room-share-blocked", shareError && "room-share-error"]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
            >
              <DoorOpen aria-hidden="true" />
              Criar sala de divisão
            </Button>
          </div>
          {roomShareBlocked && (
            <p id="room-share-blocked" className="text-center text-xs leading-4 text-muted-foreground">
              Você adicionou pessoas para dividir manualmente. Remova essas pessoas para criar uma sala.
            </p>
          )}
          {shareError && (
            <p id="room-share-error" role="alert" className="text-center text-sm text-destructive">
              {shareError}
            </p>
          )}
          <p className="text-center text-xs leading-4 text-muted-foreground">
            {roomShareCaption(inGroup, inConversation)}
          </p>
          <div className="flex items-center gap-3">
            <div className="h-px flex-1 bg-border" />
            <span className="text-xs text-muted-foreground">ou</span>
            <div className="h-px flex-1 bg-border" />
          </div>
          <Button
            variant="outline"
            className="w-full"
            onClick={handleContinue}
            disabled={!canConfirm || sharePending}
          >
            Dividir manualmente
          </Button>
          <p className="text-center text-xs leading-4 text-muted-foreground">
            Você escolhe os itens de cada pessoa.
          </p>
          {participants.length < 2 && (
            <p className="text-center text-xs leading-4 text-muted-foreground">
              Adicione pelo menos uma pessoa para dividir manualmente.
            </p>
          )}
          <button
            type="button"
            onClick={onManageParticipants}
            disabled={sharePending}
            className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border px-4 text-left transition-colors hover:bg-muted/40"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Users className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 truncate text-sm font-semibold">
                {participants.length > 1 ? "Gerenciar pessoas" : "Adicionar pessoas"}
              </span>
            </span>
            <span className="flex min-w-0 items-center gap-2">
              {participants.length > 1 && (
                <span className="min-w-0 truncate text-sm text-muted-foreground">
                  {participants.map((person) => person.name.split(" ")[0]).join(", ")}
                </span>
              )}
              <AvatarStack people={participants} />
            </span>
          </button>
        </div>
      </footer>
    </div>
  );
}
