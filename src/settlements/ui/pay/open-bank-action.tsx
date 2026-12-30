"use client";

import { Landmark } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { BANKS, type Bank, type BankId } from "@/settlements/domain/bank";
import { haptics } from "@/shared/device/haptics";
import { Button, buttonVariants } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { Popover, PopoverClose, PopoverContent, PopoverTitle, PopoverTrigger } from "@/shared/ui/popover";
import { BankIcon } from "./bank-icon";

export interface BankOpening {
  /** Null until the person says which bank is theirs. */
  bank: Bank | null;
  /** The person opened the bank and came back. */
  opened: boolean;
  /** Runs before `onOpen`, because the tap that picks a bank opens it too. */
  onChoose: (bankId: BankId) => void;
  onOpen: () => void;
}

interface OpenBankActionProps {
  opening: BankOpening;
  disabled: boolean;
}

const wideAction = "h-auto min-h-11 min-w-0 flex-1 px-3 py-1.5 text-base leading-tight whitespace-normal";

export function OpenBankAction({ opening: { bank, opened, onChoose, onOpen }, disabled }: OpenBankActionProps) {
  const [choosing, setChoosing] = useState(false);
  const [row, setRow] = useState<HTMLDivElement | null>(null);
  const picker = useRef<HTMLDivElement>(null);

  const open = () => {
    haptics.tap();
    onOpen();
  };

  return (
    <Popover open={choosing && !disabled} onOpenChange={setChoosing}>
      <div ref={setRow} className="@container flex gap-2">
        {bank && <BankLink bank={bank} main={!opened} disabled={disabled} onOpen={open} />}
        {/* One trigger for both, so choosing a bank does not drop the focus. */}
        <PopoverTrigger
          disabled={disabled}
          aria-label={bank ? "Trocar de banco" : undefined}
          render={
            bank ? (
              <Button variant="ghost" className="h-auto min-h-11 px-2 text-muted-foreground" />
            ) : (
              <Button className={wideAction} />
            )
          }
        >
          {bank ? (
            "Trocar"
          ) : (
            <>
              <Landmark aria-hidden="true" />
              Abrir banco
            </>
          )}
        </PopoverTrigger>
      </div>
      <PopoverContent
        ref={picker}
        anchor={row}
        initialFocus={(openedBy) => openedBy === "keyboard" || picker.current}
        className="max-h-[calc(var(--available-height)-max(var(--safe-area-inset-top,env(safe-area-inset-top,0px)),var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px))))] w-(--anchor-width) gap-0 overflow-hidden p-0"
      >
        <PopoverTitle className="px-4 pt-3.5 pb-0.5">Qual é o seu banco?</PopoverTitle>
        <BankGrid
          onPick={(bankId) => {
            setChoosing(false);
            onChoose(bankId);
            open();
          }}
        />
        <PopoverClose className="sr-only rounded-xl text-sm font-semibold outline-none focus-visible:not-sr-only focus-visible:absolute focus-visible:top-1 focus-visible:right-1.5 focus-visible:h-11 focus-visible:px-3 focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset">
          Fechar
        </PopoverClose>
      </PopoverContent>
    </Popover>
  );
}

function BankGrid({ onPick }: { onPick: (bankId: BankId) => void }) {
  const [hasMore, setHasMore] = useState(false);
  const watchEnd = useCallback((end: HTMLDivElement | null) => {
    if (!end) return;
    const observer = new IntersectionObserver(([entry]) => setHasMore(!entry.isIntersecting), {
      root: end.parentElement,
    });
    observer.observe(end);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="relative flex min-h-0 flex-col">
      <div className="min-h-0 scroll-pt-4 scroll-pb-20 overflow-y-auto overscroll-contain px-2">
        <div
          aria-hidden="true"
          className="pointer-events-none sticky top-0 z-10 -mb-2 h-4 bg-linear-to-b from-popover"
        />
        <div className="grid grid-cols-[repeat(auto-fit,minmax(4.125rem,1fr))]">
          {BANKS.map((bank) => (
            <a
              key={bank.id}
              href={bank.url}
              onClick={() => onPick(bank.id)}
              className="flex flex-col items-center gap-1.5 rounded-xl px-0.5 py-2 text-center text-xs font-semibold text-balance outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset motion-safe:transition-transform motion-safe:active:scale-[0.97]"
            >
              <BankIcon bank={bank} size="md" />
              {bank.name}
            </a>
          ))}
        </div>
        <div ref={watchEnd} aria-hidden="true" className="h-2" />
      </div>
      <div
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-linear-to-t from-popover transition-opacity",
          !hasMore && "opacity-0",
        )}
      />
    </div>
  );
}

function BankLink({
  bank,
  main,
  disabled,
  onOpen,
}: {
  bank: Bank;
  main: boolean;
  disabled: boolean;
  onOpen: () => void;
}) {
  const variant = main ? "default" : "outline";
  const label = (
    <>
      <BankIcon bank={bank} size="sm" className="hidden group-disabled/button:opacity-50 @[15rem]:flex" />
      <span className="min-w-0 text-left text-balance">Abrir {bank.name}</span>
    </>
  );
  // A link has no disabled state, so it only becomes one when it may be tapped.
  if (disabled)
    return (
      <Button disabled variant={variant} className={wideAction}>
        {label}
      </Button>
    );
  return (
    <a href={bank.url} onClick={onOpen} className={cn(buttonVariants({ variant }), wideAction)}>
      {label}
    </a>
  );
}
