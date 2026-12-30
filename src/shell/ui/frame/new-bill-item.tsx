"use client";

import { DoorOpen, QrCode, ScanLine } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState, type ComponentProps, type KeyboardEvent, type MouseEvent } from "react";
import { haptics } from "@/shared/device/haptics";
import { useHold } from "@/shared/device/use-hold";
import { useMediaQuery } from "@/shared/device/use-media-query";
import { buttonVariants } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { Popover, PopoverContent, PopoverTitle } from "@/shared/ui/popover";
import { WIZARD_PREFIX } from "@/shell/domain/shell-routes";
import type { HoldHint } from "./use-hold-hint";

const RAIL_QUERY = "(min-width: 48rem) and (not (max-height: 640px))";
const HOLD_HINT = "Segure para mais opções";

const SHORTCUTS = [
  { href: `${WIZARD_PREFIX}?scan=true`, icon: ScanLine, label: "Escanear nota" },
  { href: `${WIZARD_PREFIX}?room=true`, icon: DoorOpen, label: "Criar sala" },
  { href: "/sala", icon: QrCode, label: "Entrar em sala" },
];
const NEAREST_TO_THE_THUMB_LAST = [...SHORTCUTS].reverse();

function shortcutAt(x: number, y: number): HTMLElement | null {
  return document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-shortcut]") ?? null;
}

function isOver(element: HTMLElement | null, x: number, y: number): boolean {
  if (element === null) return false;
  const { left, right, top, bottom } = element.getBoundingClientRect();
  return x >= left && x <= right && y >= top && y <= bottom;
}

function HoldBubble({ rail }: { rail: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute z-10 w-max max-w-[calc(var(--app-viewport-width)-40px)] rounded-panel border border-primary bg-card px-3 py-2 text-center text-sm font-semibold text-balance text-card-foreground shadow-lg",
        "motion-safe:transition-[opacity,translate] motion-safe:duration-200 motion-safe:ease-out motion-safe:starting:opacity-0",
        rail
          ? "top-10 left-full -translate-y-1/2 motion-safe:starting:translate-x-1"
          : "bottom-full left-1/2 mb-3.5 -translate-x-1/2 motion-safe:starting:-translate-y-1",
      )}
    >
      <span
        className={cn(
          "absolute size-3 rotate-45 border-primary bg-card",
          rail
            ? "top-1/2 -left-1.5 -translate-y-1/2 border-b border-l"
            : "-bottom-1.5 left-1/2 -translate-x-1/2 border-r border-b",
        )}
      />
      {HOLD_HINT}
    </span>
  );
}

type NewBillItemProps = ComponentProps<typeof Link> & { holdHint: HoldHint };

export function NewBillItem({ holdHint, className, children, ...link }: NewBillItemProps) {
  const [button, setButton] = useState<HTMLAnchorElement | null>(null);
  const pathname = usePathname();
  const [openOn, setOpenOn] = useState<string | null>(null);
  if (openOn !== null && openOn !== pathname) setOpenOn(null);
  const open = openOn === pathname;
  const setOpen = (next: boolean) => setOpenOn(next ? pathname : null);
  const [pointed, setPointed] = useState<string | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const byKeyboard = useRef(false);
  const under = useRef<string | null>(null);
  const slid = useRef(false);
  const rail = useMediaQuery(RAIL_QUERY);

  function point(shortcut: HTMLElement | null) {
    const href = shortcut?.dataset.shortcut ?? null;
    if (href === under.current) return;
    under.current = href;
    setPointed(href);
    if (href === null) return;
    slid.current = true;
    haptics.selectionChanged();
  }

  function show() {
    haptics.impact();
    under.current = null;
    slid.current = false;
    setPointed(null);
    setOpen(true);
    holdHint.onHeld();
  }

  const hold = useHold({
    onHold: () => {
      byKeyboard.current = false;
      show();
    },
    onSlide: (x, y) => point(shortcutAt(x, y)),
    onRelease: (x, y) => {
      const shortcut = shortcutAt(x, y);
      if (shortcut) {
        shortcut.click();
        return;
      }
      point(null);
      if (slid.current && !isOver(button, x, y)) setOpen(false);
    },
    onCancel: () => point(null),
  });

  function showFromMouse(event: MouseEvent) {
    event.preventDefault();
    if (event.nativeEvent instanceof PointerEvent && event.nativeEvent.pointerType === "touch") return;
    byKeyboard.current = false;
    show();
  }

  function showFromKeyboard(event: KeyboardEvent) {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    event.preventDefault();
    byKeyboard.current = true;
    show();
  }

  return (
    <>
      <Link
        {...link}
        {...hold}
        ref={setButton}
        draggable={false}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-description={HOLD_HINT}
        onContextMenu={showFromMouse}
        onKeyDown={showFromKeyboard}
        className={cn(className, "touch-pinch-zoom select-none [-webkit-touch-callout:none]")}
      >
        {children}
        {holdHint.showing && !open && <HoldBubble rail={rail} />}
      </Link>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverContent
          ref={menu}
          anchor={button}
          side={rail ? "inline-end" : "top"}
          align={rail ? "start" : "center"}
          initialFocus={() => byKeyboard.current || menu.current}
          onContextMenu={(event) => event.preventDefault()}
          className="w-60 max-w-[calc(var(--app-viewport-width)-24px)] gap-0 p-1.5 select-none [-webkit-touch-callout:none] data-open:data-[side=inline-end]:slide-in-from-left-3 data-open:data-[side=top]:slide-in-from-bottom-3"
        >
          <PopoverTitle className="sr-only">Nova conta</PopoverTitle>
          {(rail ? SHORTCUTS : NEAREST_TO_THE_THUMB_LAST).map(({ href, icon: Icon, label }) => (
            <Link
              key={href}
              href={href}
              draggable={false}
              data-shortcut={href}
              data-pointed={pointed === href || undefined}
              onClick={() => {
                haptics.tap();
                setOpen(false);
              }}
              className={cn(
                buttonVariants({ variant: "ghost", size: "lg" }),
                "h-auto min-h-13 w-full justify-start gap-3 px-3 py-2 whitespace-normal data-pointed:bg-primary data-pointed:text-primary-foreground",
              )}
            >
              <Icon
                aria-hidden="true"
                className="size-5 text-primary-text group-data-pointed/button:text-primary-foreground"
              />
              {label}
            </Link>
          ))}
        </PopoverContent>
      </Popover>
    </>
  );
}
