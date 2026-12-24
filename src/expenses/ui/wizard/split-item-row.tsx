"use client";

import type { BillPerson } from "@/expenses/domain/bill-people";
import type { DraftItem, DraftItemSplit } from "@/expenses/domain/expense-draft";
import {
  divisionForItem,
  equalDivision,
  isItemAssigned,
  shareArcs,
  sharePercentText,
  type ItemDivisionValue,
} from "@/expenses/domain/item-division";
import { ItemDivisionEditor } from "@/expenses/ui/division/item-division-editor";
import { ItemIcon } from "@/expenses/ui/item-icon";
import { PersonShareButton, PersonToggle } from "@/expenses/ui/wizard/person-toggle";
import { formatBRL } from "@/shared/kernel/cents";
import { formatExpenseQuantity, type ExpenseQuantity } from "@/shared/kernel/quantity";
import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";
import { Money } from "@/shared/ui/money";

type SplitItemRowProps = {
  item: DraftItem;
  people: BillPerson[];
  labels: ReadonlyMap<string, string>;
  splits: DraftItemSplit[];
  expanded: boolean;
  showIcon: boolean;
  /** Set on long receipts, where items are ticked and divided together. */
  selection: { selected: boolean; toggle: () => void } | null;
  onToggle: () => void;
  onSaveDivision: (value: ItemDivisionValue) => void;
  onUnassign: (personId: string) => void;
  onCloseDivision: () => void;
};

export function SplitItemRow({
  item,
  people,
  labels,
  splits,
  expanded,
  showIcon,
  selection,
  onToggle,
  onSaveDivision,
  onUnassign,
  onCloseDivision,
}: SplitItemRowProps) {
  const peopleIds = new Set(people.map((person) => person.id));
  const division = divisionForItem(item, splits);
  const assigned = isItemAssigned(item, splits, peopleIds);
  const consumers = (division?.shares ?? [])
    .map((share) => share.participantId)
    .filter((id) => peopleIds.has(id));
  const custom = assigned && division !== null && division.mode !== "equal";
  const arcs = shareArcs(
    people.map((person) => person.id),
    assigned ? division : null,
  );
  const name = item.description || "Item sem nome";
  const Lead = selection ? "label" : "div";

  function toggleConsumer(personId: string): void {
    const next = consumers.includes(personId)
      ? consumers.filter((id) => id !== personId)
      : people.map((person) => person.id).filter((id) => id === personId || consumers.includes(id));
    if (next.length === 0) {
      onUnassign(personId);
      return;
    }
    const equal = equalDivision(next, item.totalPriceCents);
    if (equal) onSaveDivision(equal);
  }

  return (
    <li>
      <div className="space-y-2 px-3 py-2.5">
        <div className="flex min-h-8 min-w-0 items-center gap-2">
          <Lead className="-my-1.5 flex min-h-11 min-w-0 flex-1 items-center gap-2">
            {selection && (
              <input
                type="checkbox"
                checked={selection.selected}
                onChange={selection.toggle}
                aria-label={`Selecionar ${name}`}
                className="size-4 shrink-0 accent-primary"
              />
            )}
            {showIcon && <ItemIcon icon={item.icon} />}
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold" title={name}>{name}</p>
              {(item.quantity !== 1000 || !assigned) && (
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                  {item.quantity !== 1000 && (
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {formatExpenseQuantity(item.quantity as ExpenseQuantity)} × {formatBRL(item.unitPriceCents)}
                    </p>
                  )}
                  {!assigned && <Chip tone="warning">Pendente</Chip>}
                </div>
              )}
            </div>
          </Lead>
          <Money cents={item.totalPriceCents} className="shrink-0 text-sm" />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            aria-label={`Ajustar divisão de ${name}`}
            onClick={onToggle}
            className="shrink-0 px-2"
          >
            {expanded ? "Fechar" : "Ajustar"}
          </Button>
        </div>
        {!expanded && (
          <div role="group" aria-label={`Quem consumiu ${name}`} className="flex flex-wrap gap-1">
            {people.map((person, index) => {
              const arc = arcs[index];
              const shortName = labels.get(person.id) ?? person.name;
              const selected = consumers.includes(person.id);
              const personProps = {
                id: person.id,
                label: arc.consumed
                  ? `${shortName}: ${sharePercentText(arc.basisPoints)} · ${formatBRL(arc.cents)}`
                  : shortName,
                name: person.name,
                avatarUrl: person.avatarUrl,
                isGuest: person.isGuest,
                selected,
                arc,
              };
              return custom ? (
                <PersonShareButton key={person.id} {...personProps} onOpen={onToggle} />
              ) : (
                <PersonToggle
                  key={person.id}
                  {...personProps}
                  onToggle={() => toggleConsumer(person.id)}
                />
              );
            })}
          </div>
        )}
      </div>
      {expanded && (
        <ItemDivisionEditor
          itemId={item.id}
          itemName={name}
          itemCents={item.totalPriceCents}
          participants={people}
          value={division}
          onSave={onSaveDivision}
          onClose={onCloseDivision}
        />
      )}
    </li>
  );
}
