"use client";

import { Equal } from "lucide-react";
import { useState } from "react";
import { billPeople } from "@/expenses/domain/bill-people";
import type { DraftItem, DraftItemSplit, Guest } from "@/expenses/domain/expense-draft";
import { equalDivision, isItemAssigned, type ItemDivisionValue } from "@/expenses/domain/item-division";
import { isItemIcon } from "@/expenses/domain/item-icons";
import { SplitBatchPanel } from "@/expenses/ui/wizard/split-batch-panel";
import { SplitItemRow } from "@/expenses/ui/wizard/split-item-row";
import { displayNames } from "@/people/domain/display-name";
import type { Person } from "@/people/domain/person";
import { Button } from "@/shared/ui/button";
import { Money } from "@/shared/ui/money";

/** Above this many items, tapping every row is the slow way. */
const DENSE_ITEM_THRESHOLD = 6;
export interface SplitSectionProps {
  viewerId: string;
  items: DraftItem[];
  participants: Person[];
  guests: Guest[];
  splits: DraftItemSplit[];
  serviceFeeCents: number;
  fixedFees: number;
  grandTotal: number;
  expandedId: string | null;
  onToggleItem: (itemId: string) => void;
  onSaveDivision: (itemId: string, value: ItemDivisionValue) => void;
  onUnassign: (itemId: string, personId: string) => void;
  onCloseDivision: () => void;
  onAssignSelected: (itemIds: string[], personIds: string[]) => void;
}

export function SplitSection({
  viewerId,
  items,
  participants,
  guests,
  splits,
  serviceFeeCents,
  fixedFees,
  grandTotal,
  expandedId,
  onToggleItem,
  onSaveDivision,
  onUnassign,
  onCloseDivision,
  onAssignSelected,
}: SplitSectionProps) {
  const people = billPeople(participants, guests);
  const peopleIds = new Set(people.map((person) => person.id));
  const labels = displayNames(people, { style: "short", viewerId });
  const unassignedCount = items.filter((item) => !isItemAssigned(item, splits, peopleIds)).length;
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const showItemIcons = items.some((item) => isItemIcon(item.icon));

  function divideAllEqually(): void {
    for (const item of items) {
      const division = equalDivision(people.map((person) => person.id), item.totalPriceCents);
      if (division) onSaveDivision(item.id, division);
    }
  }

  // Short receipts are quicker to tap through than to select; the batch
  // controls only earn their space once a receipt is long enough that
  // opening every row is the slow way.
  const dense = items.length > DENSE_ITEM_THRESHOLD;

  return (
    <div className="space-y-3 px-4 py-3">
      <div className="flex min-h-9 items-center justify-between gap-3 px-1">
        <p className="min-w-0 text-xs text-muted-foreground">
          {unassignedCount === 0
            ? null
            : unassignedCount === 1
              ? "1 item sem divisão"
              : `${unassignedCount} de ${items.length} itens sem divisão`}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={divideAllEqually}
          disabled={people.length === 0 || items.length === 0}
          className="shrink-0"
        >
          <Equal aria-hidden="true" />
          Dividir tudo igualmente
        </Button>
      </div>
      {dense && (
        <SplitBatchPanel
          itemIds={items.map((item) => item.id)}
          people={people}
          labels={labels}
          selectedIds={selectedIds}
          onSelect={setSelectedIds}
          onAssign={onAssignSelected}
        />
      )}
      <ul className="divide-y divide-border overflow-hidden rounded-panel border bg-card">
        {items.map((item) => (
          <SplitItemRow
            key={item.id}
            item={item}
            people={people}
            labels={labels}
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
            onCloseDivision={onCloseDivision}
          />
        ))}
      </ul>
      <dl className="space-y-1 px-1 text-sm">
        <div className="flex items-baseline justify-between gap-3 text-muted-foreground">
          <dt>Taxa de serviço</dt>
          <dd><Money cents={serviceFeeCents} className="text-sm" /></dd>
        </div>
        {fixedFees > 0 && (
          <div className="flex items-baseline justify-between gap-3 text-muted-foreground">
            <dt>Taxas fixas</dt>
            <dd><Money cents={fixedFees} className="text-sm" /></dd>
          </div>
        )}
        <div className="flex items-baseline justify-between gap-3 font-bold">
          <dt>Total</dt>
          <dd><Money cents={grandTotal} className="text-sm font-bold" /></dd>
        </div>
      </dl>
    </div>
  );
}
