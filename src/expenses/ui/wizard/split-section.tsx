"use client";

import { Equal, UserPlus } from "lucide-react";
import { useState } from "react";
import { centsAbove } from "@/expenses/domain/edit-items";
import type { DraftItem, DraftItemSplit } from "@/expenses/domain/expense-draft";
import { equalDivision, type ItemDivisionValue } from "@/expenses/domain/item-division";
import { isItemIcon } from "@/expenses/domain/item-icons";
import { AmountLine } from "@/expenses/ui/amount-line";
import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import { SplitBatchPanel } from "@/expenses/ui/wizard/split-batch-panel";
import { SplitItemRow } from "@/expenses/ui/wizard/split-item-row";
import { Button } from "@/shared/ui/button";

/** Above this many items, tapping every row is the slow way. */
const DENSE_ITEM_THRESHOLD = 6;

export interface SplitSectionProps {
  items: DraftItem[];
  people: SplitPerson[];
  splits: DraftItemSplit[];
  serviceFeeCents: number;
  fixedFees: number;
  discountCents: number;
  expandedId: string | null;
  onToggleItem: (itemId: string) => void;
  onSaveDivision: (itemId: string, value: ItemDivisionValue) => void;
  onUnassign: (itemId: string, personId: string) => void;
  onAssignSelected: (itemIds: string[], personIds: string[]) => void;
  /** Null when nobody else can come in. */
  onAddPerson: (() => void) | null;
}

export function SplitSection({
  items,
  people,
  splits,
  serviceFeeCents,
  fixedFees,
  discountCents,
  expandedId,
  onToggleItem,
  onSaveDivision,
  onUnassign,
  onAssignSelected,
  onAddPerson,
}: SplitSectionProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const showItemIcons = items.some((item) => isItemIcon(item.icon));

  function divideAllEqually(): void {
    for (const item of items) {
      const division = equalDivision(
        people.map((person) => person.id),
        item.totalPriceCents,
        centsAbove(items, item.id),
      );
      if (division) onSaveDivision(item.id, division);
    }
  }

  // Short receipts are quicker to tap through than to select; the batch
  // controls only earn their space once a receipt is long enough that
  // opening every row is the slow way.
  const dense = items.length > DENSE_ITEM_THRESHOLD;

  return (
    <div className="space-y-1">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={divideAllEqually}
        disabled={people.length === 0 || items.length === 0}
        className="-ml-3 text-primary-text"
      >
        <Equal aria-hidden="true" />
        Tudo igual pra todos
      </Button>
      {dense && (
        <SplitBatchPanel
          itemIds={items.map((item) => item.id)}
          people={people}
          selectedIds={selectedIds}
          onSelect={setSelectedIds}
          onAssign={onAssignSelected}
        />
      )}
      <ul aria-label="Itens" className="divide-y divide-border border-t border-border">
        {items.map((item) => (
          <SplitItemRow
            key={item.id}
            item={item}
            centsBefore={centsAbove(items, item.id)}
            people={people}
            splits={splits}
            expanded={expandedId === item.id}
            showIcon={showItemIcons}
            selection={
              dense
                ? {
                    selected: selectedIds.includes(item.id),
                    toggle: () =>
                      setSelectedIds((prev) =>
                        prev.includes(item.id) ? prev.filter((id) => id !== item.id) : [...prev, item.id],
                      ),
                  }
                : null
            }
            onToggle={() => onToggleItem(item.id)}
            onSaveDivision={(value) => onSaveDivision(item.id, value)}
            onUnassign={(personId) => onUnassign(item.id, personId)}
          />
        ))}
      </ul>
      {(serviceFeeCents > 0 || fixedFees > 0 || discountCents > 0) && (
        <div className="space-y-1 border-t border-border pt-2">
          {serviceFeeCents > 0 && <AmountLine label="Taxa de serviço" cents={serviceFeeCents} />}
          {fixedFees > 0 && <AmountLine label="Taxas fixas" cents={fixedFees} />}
          {discountCents > 0 && <AmountLine label="Desconto" cents={-discountCents} />}
        </div>
      )}
      {onAddPerson && (
        <Button type="button" variant="ghost" size="sm" className="-ml-3 text-primary-text" onClick={onAddPerson}>
          <UserPlus aria-hidden="true" />
          Outra pessoa
        </Button>
      )}
    </div>
  );
}
