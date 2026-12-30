"use client";

import { type LucideIcon, Plus } from "lucide-react";
import { useState } from "react";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { IconButton } from "@/shared/ui/icon-button";
import { Popover, PopoverContent, PopoverTitle } from "@/shared/ui/popover";

export interface ComposerMenuItem {
  label: string;
  icon: LucideIcon;
  disabled?: boolean;
  /** Receives the plus button, so what opens next can sit beside it. */
  onSelect: (anchor: HTMLElement) => void;
  "data-testid"?: string;
}

/** What a chat can add besides a message, by name, behind one plus. */
export function ComposerMenu({ items }: { items: readonly ComposerMenuItem[] }) {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  return (
    <>
      <IconButton
        aria-label="Adicionar"
        title="Adicionar"
        aria-haspopup="dialog"
        aria-expanded={open}
        className="rounded-full text-primary-text hover:text-primary-text"
        onClick={(event) => {
          haptics.tap();
          setAnchor(event.currentTarget);
          setOpen(true);
        }}
      >
        <Plus className="size-5 motion-safe:transition-transform motion-safe:in-aria-expanded:rotate-45" />
      </IconButton>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverContent
          anchor={anchor}
          side="top"
          align="start"
          className="w-64 max-w-[calc(var(--app-viewport-width)-24px)] gap-0 p-1.5"
        >
          <PopoverTitle className="sr-only">Adicionar</PopoverTitle>
          {items.map(({ label, icon: Icon, disabled, onSelect, "data-testid": testId }) => (
            <Button
              key={label}
              variant="ghost"
              size="lg"
              className="w-full justify-start"
              disabled={disabled}
              data-testid={testId}
              onClick={() => {
                if (!anchor) return;
                setOpen(false);
                anchor.focus();
                onSelect(anchor);
              }}
            >
              <Icon aria-hidden="true" className="text-muted-foreground" />
              {label}
            </Button>
          ))}
        </PopoverContent>
      </Popover>
    </>
  );
}
