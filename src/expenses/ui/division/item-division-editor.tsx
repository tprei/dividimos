"use client";

import { Check } from "lucide-react";
import type { BillPerson } from "@/expenses/domain/bill-people";
import { divisionStatusText, type ItemDivisionValue } from "@/expenses/domain/item-division";
import { DivisionModePills } from "@/expenses/ui/division/division-mode-pills";
import { DivisionPersonRow } from "@/expenses/ui/division/division-person-row";
import { useDivisionAutosave } from "@/expenses/ui/division/use-division-autosave";
import { useItemDivisionDraft } from "@/expenses/ui/division/use-item-division-draft";
import { useInvitedUserIds } from "@/expenses/ui/wizard/use-invited-user-ids";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

export interface ItemDivisionEditorProps {
  itemId: string;
  itemName: string;
  itemCents: number;
  participants: BillPerson[];
  value: ItemDivisionValue | null;
  onSave: (value: ItemDivisionValue) => void;
  onClose: () => void;
}

export function ItemDivisionEditor({
  itemId,
  itemName,
  itemCents,
  participants,
  value,
  onSave,
  onClose,
}: ItemDivisionEditorProps) {
  const participantIds = participants.map((participant) => participant.id);
  const draft = useItemDivisionDraft({ itemCents, participantIds, value });
  const flush = useDivisionAutosave({ value, draft: draft.draft, onSave });
  const invitedUserIds = useInvitedUserIds();
  const { division } = draft;

  const handleDone = () => {
    flush();
    onClose();
  };

  return (
    <div className="space-y-3 border-t border-dashed border-border bg-muted/30 px-4 pt-3 pb-4">
      <DivisionModePills
        value={draft.mode}
        onChange={draft.setMode}
        groupLabel={`Modo de divisão de ${itemName}`}
        idPrefix={`modo-divisao-${itemId}`}
      />
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">Pessoas</p>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={draft.selectAll}>
            Todos
          </Button>
          <Button variant="ghost" size="sm" onClick={draft.selectNone}>
            Nenhum
          </Button>
          {/* Closing is explicit and separate from autosave: saving a valid
              edit must never collapse the editor under the user. */}
          <Button
            variant="ghost"
            size="icon"
            onClick={handleDone}
            aria-label={`Concluir divisão de ${itemName}`}
          >
            <Check className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div className="sticky top-0 z-10 -mx-4 bg-muted px-4 py-2">
        <div className="flex items-center justify-between gap-3 text-xs">
          <span className="text-muted-foreground">Total do item</span>
          <Money cents={itemCents} className="text-xs" />
        </div>
        <p
          aria-live="polite"
          className={cn(
            "min-h-4 text-xs font-semibold",
            division.ok ? "text-muted-foreground" : "text-destructive",
          )}
        >
          {divisionStatusText(division, draft.mode)}
        </p>
      </div>
      <div className="divide-y divide-border overflow-hidden rounded-2xl border border-input bg-card">
        {participants.map((person) => (
          <DivisionPersonRow
            key={person.id}
            person={person}
            itemId={itemId}
            itemName={itemName}
            itemCents={itemCents}
            invited={invitedUserIds.has(person.id)}
            draft={draft}
          />
        ))}
      </div>
      {!division.ok && (
        <p className="text-xs text-muted-foreground">
          Divisão incompleta. Ao fechar, vale a última divisão salva.
        </p>
      )}
    </div>
  );
}
