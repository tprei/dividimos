"use client";

import { Ban, CircleQuestionMark, MoreHorizontal } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/shared/ui/popover";
import { useConfirmation } from "@/shared/ui/use-confirmation";

interface RoomHostMenuProps {
  disabled?: boolean;
  onShowGuide: () => void;
  onCancel: () => Promise<void>;
}

export function RoomHostMenu({ disabled = false, onShowGuide, onCancel }: RoomHostMenuProps) {
  const [open, setOpen] = useState(false);
  const { confirm, confirmation } = useConfirmation();

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          aria-label="Mais"
          className="flex size-11 shrink-0 items-center justify-center rounded-xl hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
        >
          <MoreHorizontal aria-hidden="true" className="size-5" />
        </PopoverTrigger>
        <PopoverContent align="end" className="w-52 gap-1">
          <Button
            variant="ghost"
            className="justify-start"
            onClick={() => {
              setOpen(false);
              onShowGuide();
            }}
          >
            <CircleQuestionMark aria-hidden="true" className="size-4" />
            Como funciona
          </Button>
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
