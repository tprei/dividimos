"use client";

import { Minus, Plus } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import { BrandMark } from "@/components/shared/brand-mark";
import { Button } from "@/components/ui/button";
import { PillButton } from "@/components/ui/pill-button";
import { haptics } from "@/hooks/use-haptics";
import { claimStepperFor, formatRoomTicks } from "@/lib/assignment-room-quantity";
import { cn } from "@/lib/utils";

export interface RoomClaimStepperProps {
  itemId: string;
  itemName: string;
  quantityMilliunits: number;
  savedTicks: number;
  availableTicks: number;
  disabled: boolean;
  pending: boolean;
  onClaim: (itemId: string, ticks: number) => void;
  children?: ReactNode;
}

type ClaimStep = "minus" | "plus" | "part";

const stepClass = "rounded-full focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-info-text";

const PARTS = {
  half: { name: "Metade", figure: "1/2" },
  third: { name: "Um terço", figure: "1/3" },
  quarter: { name: "Um quarto", figure: "1/4" },
};

export function RoomQuantityFigure({ quantity }: { quantity: string }) {
  const slash = quantity.indexOf("/");
  if (slash < 0) return quantity;
  return (
    <span className="relative inline-flex items-baseline tabular-nums">
      <span className="sr-only">{quantity}</span>
      <span aria-hidden="true" className="relative -top-[0.38em] text-fraction-digit leading-none">{quantity.slice(0, slash)}</span>
      <span aria-hidden="true" className="mx-px text-fraction-slash font-semibold">/</span>
      <span aria-hidden="true" className="text-fraction-digit leading-none">{quantity.slice(slash + 1)}</span>
    </span>
  );
}

function spokenQuantity(quantity: string): string {
  switch (quantity) {
    case "1/2": return "metade";
    case "1/3": return "um terço";
    case "1/4": return "um quarto";
    default: return quantity;
  }
}

export function RoomClaimStepper({ itemId, itemName, quantityMilliunits, savedTicks, availableTicks, disabled, pending, onClaim, children }: RoomClaimStepperProps) {
  const [open, setOpen] = useState(false);
  const [claimingStep, setClaimingStep] = useState<ClaimStep | null>(null);
  const partsId = useId();
  const quantityButton = useRef<HTMLButtonElement>(null);
  const { wholeUnits, minusTicks, plusTicks, parts } = claimStepperFor({ quantityMilliunits, savedTicks, availableTicks });
  const quantity = formatRoomTicks(savedTicks);

  function claim(ticks: number, step: ClaimStep) {
    haptics.selectionChanged();
    setClaimingStep(step);
    onClaim(itemId, ticks);
  }

  function closeParts() {
    setOpen(false);
    quantityButton.current?.focus();
  }

  return (
    <div
      className="contents"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        event.preventDefault();
        event.stopPropagation();
        closeParts();
      }}
    >
      <div role="group" aria-label={`Quantidade de ${itemName}`} className="col-start-2 row-start-1 flex min-h-11 items-center self-center rounded-full border border-border bg-card">
        <Button type="button" variant="ghost" size="icon" aria-label={wholeUnits ? "Diminuir uma unidade" : "Zerar quantidade"} disabled={disabled || minusTicks === null} pending={pending && claimingStep === "minus"} className={stepClass} onClick={() => { if (minusTicks !== null) claim(minusTicks, "minus"); }}>
          <Minus aria-hidden="true" strokeWidth={2.5} />
        </Button>
        <button
          ref={quantityButton}
          type="button"
          aria-label={`${spokenQuantity(quantity)} de ${itemName}, pegar uma parte`}
          aria-expanded={open}
          aria-controls={open ? partsId : undefined}
          disabled={disabled}
          onClick={() => setOpen(!open)}
          className="group/quantity flex h-11 min-w-11 items-center justify-center outline-none disabled:opacity-50"
        >
          <span className={cn("flex h-8 min-w-8 items-center justify-center rounded-sm px-1.5 text-base font-bold tabular-nums group-focus-visible/quantity:ring-2 group-focus-visible/quantity:ring-info-text", open ? "bg-info-text/10 text-info-text" : "bg-muted group-hover/quantity:bg-muted-foreground/15")}>
            {pending && claimingStep === "part" ? <BrandMark state="working" className="size-5" /> : <RoomQuantityFigure quantity={quantity} />}
          </span>
        </button>
        <Button type="button" variant="ghost" size="icon" aria-label={wholeUnits ? "Aumentar uma unidade" : "Pegar o item inteiro"} disabled={disabled || plusTicks === null} pending={pending && claimingStep === "plus"} className={stepClass} onClick={() => { if (plusTicks !== null) claim(plusTicks, "plus"); }}>
          <Plus aria-hidden="true" strokeWidth={2.5} />
        </Button>
      </div>
      {children}
      {open && (
        <div id={partsId} role="group" aria-label={`${itemName}: parte de uma unidade`} className="col-span-2 row-start-3 mt-2 flex min-h-11 max-w-full flex-wrap justify-self-end rounded-3xl border border-border bg-card">
          {parts.map(({ kind, ticks, selected, disabled: partDisabled }) => (
            <PillButton
              key={kind}
              tone="ghost"
              aria-label={kind === "rest" ? `O resto, ${formatRoomTicks(ticks)}` : PARTS[kind].name}
              aria-pressed={selected}
              disabled={disabled || partDisabled}
              className={cn(stepClass, "[&>span]:text-base [&>span]:font-bold", kind === "rest" && "[&>span]:text-sm", selected && "[&>span]:bg-info-text/10 [&>span]:text-info-text")}
              onClick={() => { closeParts(); claim(ticks, "part"); }}
            >
              {kind === "rest" ? "Resto" : <RoomQuantityFigure quantity={PARTS[kind].figure} />}
            </PillButton>
          ))}
        </div>
      )}
    </div>
  );
}
