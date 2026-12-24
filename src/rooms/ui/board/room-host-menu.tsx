"use client";

import { Ban, MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { useConfirmation } from "@/shared/ui/use-confirmation";

export function RoomHostMenu({ disabled = false, onCancel }: { disabled?: boolean; onCancel: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const { confirm, confirmation } = useConfirmation();

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger aria-label="Mais" className="flex size-11 shrink-0 items-center justify-center rounded-xl hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary">
          <MoreHorizontal aria-hidden="true" className="size-5" />
        </PopoverTrigger>
        <PopoverContent align="end" className="w-52">
          <Button
            variant="ghost"
            className="justify-start text-destructive-text"
            disabled={disabled}
            onClick={() => {
              setOpen(false);
              void confirm({
                title: "Cancelar a sala?",
                description: "A sala fecha pra todo mundo e a conta não é registrada.",
                confirmLabel: "Cancelar sala",
                cancelLabel: "Voltar",
                pendingLabel: "Cancelando…",
                run: onCancel,
              });
            }}
          >
            <Ban aria-hidden="true" className="size-4" />
            Cancelar sala
          </Button>
        </PopoverContent>
      </Popover>
      {confirmation}
    </>
  );
}
