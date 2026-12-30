"use client";

import { useReducedMotion } from "framer-motion";
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { haptics } from "@/shared/device/haptics";
import { halfCents, hasHalf, moveOnRuler, rulerLabel, rulerStep, snapToRuler } from "@/shared/ui/amount-ruler-steps";
import { formatBRL } from "@/shared/kernel/cents";

/** Pixels between two ticks. */
const GAP = 7;
/** A finger that stopped for this long has let the ruler come to rest. */
const REST_MS = 140;
/** Captions closer than this to "Metade" or "Tudo" would run into them. */
const CAPTION_ROOM_PX = 44;
const PAGE_TICKS = 10;

export interface AmountRulerProps {
  maxCents: number;
  valueCents: number;
  onChange: (cents: number) => void;
  label: string;
  disabled?: boolean;
}

interface Mark {
  cents: number;
  text: string;
}

function tickPath(ticks: readonly number[], height: number): string {
  return ticks.map((tick) => `M${tick * GAP + 1} 0v${height}`).join("");
}

function Scale({ maxCents, step }: { maxCents: number; step: number }) {
  const x = (cents: number) => (cents / step) * GAP;
  const ticks = Array.from({ length: Math.floor(maxCents / step) + 1 }, (_, tick) => tick);
  const magnets: Mark[] = [
    ...(hasHalf(maxCents) ? [{ cents: halfCents(maxCents), text: "Metade" }] : []),
    { cents: maxCents, text: "Tudo" },
  ];
  const captions = ticks
    .filter((tick) => tick % 20 === 0)
    .map((tick) => tick * step)
    .filter((cents) => magnets.every((magnet) => Math.abs(x(cents) - x(magnet.cents)) > CAPTION_ROOM_PX));
  const caption = "absolute top-8 -translate-x-1/2 text-xs whitespace-nowrap tabular-nums";
  return (
    <div className="relative h-full">
      <svg
        width={x(maxCents) + 2}
        height="28"
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        className="absolute top-1 -left-px overflow-visible"
      >
        <path
          d={tickPath(
            ticks.filter((tick) => tick % 5 !== 0),
            9,
          )}
          className="stroke-foreground/20"
        />
        <path
          d={tickPath(
            ticks.filter((tick) => tick % 10 === 5),
            13,
          )}
          className="stroke-foreground/30"
        />
        <path
          d={tickPath(
            ticks.filter((tick) => tick % 10 === 0),
            19,
          )}
          className="stroke-foreground/55"
        />
        {magnets.map(({ cents, text }) => (
          <path key={text} d={`M${x(cents) + 1} 0v24`} strokeWidth="3" className="stroke-primary" />
        ))}
      </svg>
      {captions.map((cents) => (
        <span key={cents} className={`${caption} font-semibold text-muted-foreground`} style={{ left: x(cents) }}>
          {rulerLabel(cents)}
        </span>
      ))}
      {magnets.map(({ cents, text }) => (
        <span key={text} className={`${caption} font-bold text-primary-text`} style={{ left: x(cents) }}>
          {text}
        </span>
      ))}
    </div>
  );
}

/**
 * A scale that slides under a fixed pointer, moved by the phone's own scrolling
 * so it keeps its momentum. It catches on the half and the whole. An invisible
 * range input does the same job for keyboards and screen readers.
 */
export function AmountRuler({ maxCents, valueCents, onChange, label, disabled = false }: AmountRulerProps) {
  const reducedMotion = useReducedMotion();
  const scroller = useRef<HTMLDivElement>(null);
  /** Where this component last put the scale, so its own scroll events are not read back as a choice. */
  const placedAt = useRef<number | null>(null);
  /** The amount the last scroll chose: the scale is already there and must not be pulled away mid-swipe. */
  const chosen = useRef<number | null>(null);
  const drawnFor = useRef(maxCents);
  const touching = useRef(false);
  const dragFrom = useRef<number | null>(null);
  const rest = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const step = rulerStep(maxCents);
  const left = (valueCents / step) * GAP;

  useLayoutEffect(() => {
    const node = scroller.current;
    if (node === null || (chosen.current === valueCents && drawnFor.current === maxCents)) return;
    chosen.current = null;
    drawnFor.current = maxCents;
    node.scrollLeft = left;
    placedAt.current = node.scrollLeft;
  }, [valueCents, maxCents, left]);

  useEffect(() => () => clearTimeout(rest.current), []);

  const settleSoon = () => {
    clearTimeout(rest.current);
    rest.current = setTimeout(() => {
      const node = scroller.current;
      if (node === null || touching.current || chosen.current === null) return;
      const target = (chosen.current / step) * GAP;
      if (Math.abs(node.scrollLeft - target) < 1) return;
      node.scrollTo({ left: target, behavior: reducedMotion ? "auto" : "smooth" });
    }, REST_MS);
  };

  const choose = (next: number) => {
    if (next === valueCents) return;
    if (next === maxCents || next === halfCents(maxCents) || next % (step * 5) === 0) haptics.selectionChanged();
    onChange(next);
  };

  const handleScroll = () => {
    const node = scroller.current;
    if (node === null || disabled) return;
    if (placedAt.current !== null && Math.abs(node.scrollLeft - placedAt.current) < 1) return;
    placedAt.current = null;
    const next = snapToRuler((node.scrollLeft / GAP) * step, maxCents);
    chosen.current = next;
    choose(next);
    settleSoon();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const moves: Record<string, number> = {
      ArrowLeft: -1,
      ArrowDown: -1,
      ArrowRight: 1,
      ArrowUp: 1,
      PageDown: -PAGE_TICKS,
      PageUp: PAGE_TICKS,
      Home: -Infinity,
      End: Infinity,
    };
    const ticks = moves[event.key];
    if (ticks === undefined) return;
    event.preventDefault();
    chosen.current = null;
    choose(
      Number.isFinite(ticks)
        ? moveOnRuler(valueCents, ticks, maxCents)
        : ticks > 0
          ? maxCents
          : Math.min(step, maxCents),
    );
  };

  // Touch scrolls by itself; a mouse has nothing to grab a scroller with.
  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse" || disabled) return;
    dragFrom.current = event.clientX + event.currentTarget.scrollLeft;
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragFrom.current !== null) event.currentTarget.scrollLeft = dragFrom.current - event.clientX;
  };
  const endDrag = () => {
    dragFrom.current = null;
  };

  return (
    <div className="relative rounded-panel has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
      <div
        ref={scroller}
        aria-hidden="true"
        data-testid="amount-ruler"
        onScroll={handleScroll}
        onTouchStart={() => {
          touching.current = true;
        }}
        onTouchEnd={() => {
          touching.current = false;
          settleSoon();
        }}
        onTouchCancel={() => {
          touching.current = false;
          settleSoon();
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        className="cursor-grab overflow-x-auto overflow-y-hidden overscroll-x-contain select-none [mask-image:linear-gradient(to_right,transparent,black_18%,black_82%,transparent)] [scrollbar-width:none] active:cursor-grabbing [&::-webkit-scrollbar]:hidden"
      >
        <div className="box-content h-14 px-[50%]" style={{ width: (maxCents / step) * GAP }}>
          <Scale maxCents={maxCents} step={step} />
        </div>
      </div>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-1/2 h-8 w-1 -translate-x-1/2 rounded-full bg-foreground ring-3 ring-card"
      />
      <span className="pointer-events-none absolute inset-0 opacity-0">
        <input
          type="range"
          aria-label={label}
          aria-valuetext={formatBRL(valueCents)}
          min={0}
          max={maxCents}
          step={1}
          value={valueCents}
          disabled={disabled}
          onKeyDown={handleKeyDown}
          onChange={(event) => {
            const next = Number(event.target.value);
            // A screen reader steps by one cent, which would round straight back.
            const nudged = Math.abs(next - valueCents) < step;
            chosen.current = null;
            choose(
              nudged ? moveOnRuler(valueCents, next > valueCents ? 1 : -1, maxCents) : snapToRuler(next, maxCents),
            );
          }}
        />
      </span>
    </div>
  );
}
