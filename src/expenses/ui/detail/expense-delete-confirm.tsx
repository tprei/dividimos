"use client";

import { useRef } from "react";
import { Button } from "@/shared/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
} from "@/shared/ui/popover";

export function ExpenseDeleteConfirm({
  open,
  onOpenChange,
  anchor,
  working,
  onDelete,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchor: HTMLButtonElement | null;
  working: boolean;
  onDelete: () => Promise<void>;
}) {
  // Default focus of the delete confirmation stays on the safe action.
  const cancelFocusRef = useRef<HTMLButtonElement>(null);

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverContent
        anchor={anchor}
        side="bottom"
        align="end"
        initialFocus={cancelFocusRef}
      >
        <PopoverTitle>Excluir conta?</PopoverTitle>
        <PopoverDescription>
          Todas as pessoas do grupo vão ver que a conta foi excluída.
        </PopoverDescription>
        <div className="flex gap-2">
          <Button
            ref={cancelFocusRef}
            variant="outline"
            className="flex-1"
            onClick={() => onOpenChange(false)}
          >
            Cancelar
          </Button>
          <Button
            variant="destructive"
            className="flex-1"
            pending={working}
            pendingLabel="Excluindo…"
            onClick={onDelete}
          >
            Excluir
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
