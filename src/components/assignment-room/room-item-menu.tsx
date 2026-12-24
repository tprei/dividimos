"use client";

import { Ellipsis, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { BrandMark } from "@/components/shared/brand-mark";
import { SplitModeTag } from "@/components/shared/split-mode-tag";
import { buttonVariants } from "@/components/ui/button-variants";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { AssignmentItemSplitMode } from "@/expenses/domain/claim-mode";

export interface RoomItemMenuProps {
  itemName: string;
  triggerId: string;
  splitMode: AssignmentItemSplitMode;
  disabled: boolean;
  switching: boolean;
  onSwitch: (splitMode: AssignmentItemSplitMode) => void;
  onAdjust: () => void;
}

const focusClass = "focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary-text";
const actionClass = buttonVariants({ variant: "ghost", className: cn(focusClass, "min-h-11 w-full justify-start rounded-xl px-3 text-sm") });

export function RoomItemMenu({ itemName, triggerId, splitMode, disabled, switching, onSwitch, onAdjust }: RoomItemMenuProps) {
  const [open, setOpen] = useState(false);
  const target = splitMode === "shared" ? "per_unit" : "shared";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        id={triggerId}
        aria-label={`Mais opções de ${itemName}`}
        aria-busy={switching ? true : undefined}
        data-waiting={switching ? "" : undefined}
        disabled={disabled || switching}
        className={cn(buttonVariants({ variant: "ghost", size: "icon" }), focusClass, "shrink-0 aria-expanded:bg-muted")}
      >
        {switching ? <BrandMark state="working" className="size-5" /> : <Ellipsis aria-hidden="true" className="size-5" />}
      </PopoverTrigger>
      <PopoverContent align="end" aria-label={`Opções de ${itemName}`} className="w-60 p-1.5">
        <PopoverClose type="button" className={actionClass} disabled={disabled} onClick={() => onSwitch(target)}>
          <span className="pl-6">
            Mudar para <SplitModeTag mode={target} className="[&>svg]:absolute [&>svg]:top-1/2 [&>svg]:left-3 [&>svg]:-translate-y-1/2" />
          </span>
        </PopoverClose>
        <PopoverClose type="button" className={actionClass} disabled={disabled} onClick={onAdjust}>
          <SlidersHorizontal aria-hidden="true" className="size-4 text-muted-foreground" />
          Ajustar valores
        </PopoverClose>
      </PopoverContent>
    </Popover>
  );
}
