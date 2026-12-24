"use client";

import { useState } from "react";
import type { SplitPerson } from "@/expenses/ui/division/split-editor";
import { PersonToggle } from "@/expenses/ui/wizard/person-toggle";
import { Button } from "@/shared/ui/button";

type SplitBatchPanelProps = {
  itemIds: string[];
  people: SplitPerson[];
  selectedIds: string[];
  onSelect: (itemIds: string[]) => void;
  onAssign: (itemIds: string[], personIds: string[]) => void;
};

/** Divides many items at once among the same people. */
export function SplitBatchPanel({ itemIds, people, selectedIds, onSelect, onAssign }: SplitBatchPanelProps) {
  const [batchPeopleIds, setBatchPeopleIds] = useState<string[]>([]);
  const allSelected = itemIds.length > 0 && selectedIds.length === itemIds.length;
  const chosenIds = batchPeopleIds.filter((id) => people.some((person) => person.id === id));

  function applyBatch(): void {
    onAssign(selectedIds, chosenIds);
    onSelect([]);
  }

  return (
    <div className="space-y-2 pb-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={() => onSelect(allSelected ? [] : itemIds)}
            className="size-4 accent-primary"
          />
          Selecionar todos
        </label>
        <span className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {selectedIds.length} de {itemIds.length} selecionados
        </span>
      </div>
      {selectedIds.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Dividir itens selecionados entre">
            {people.map((person) => (
              <PersonToggle
                key={person.id}
                id={person.id}
                label={person.label}
                name={person.name}
                avatarUrl={person.avatarUrl}
                isGuest={person.isGuest}
                selected={batchPeopleIds.includes(person.id)}
                onToggle={() =>
                  setBatchPeopleIds((prev) =>
                    prev.includes(person.id) ? prev.filter((id) => id !== person.id) : [...prev, person.id],
                  )
                }
              />
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={applyBatch} disabled={chosenIds.length === 0}>
              Dividir {selectedIds.length} {selectedIds.length === 1 ? "item" : "itens"} igualmente
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => onSelect([])}>
              Limpar seleção
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
