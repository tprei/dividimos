"use client";

import { ChevronUp } from "lucide-react";
import type { ReactNode } from "react";
import { haptics } from "@/shared/device/haptics";
import { cn } from "@/shared/ui/cn";

export interface CheckLineProps {
  /** What the line answers, such as "Pagou". */
  label: string;
  /** Avatars beside the answer. */
  leading?: ReactNode;
  value: string;
  note?: ReactNode;
  /** Word on the right that says the line can change. Null for an answer with nothing to change. */
  action: string | null;
  onAct?: () => void;
  open?: boolean;
  /** The controls that change the answer, in place. */
  children?: ReactNode;
}

/** Brings the opened controls into view when they start below the fold. */
function reveal(node: HTMLElement | null) {
  node?.scrollIntoView?.({ block: "nearest" });
}

/** One answer of the bill, that opens in place to be changed. */
export function CheckLine({ label, leading, value, note, action, onAct, open = false, children }: CheckLineProps) {
  const content = (
    <>
      <span className="w-13 shrink-0 text-sm text-muted-foreground large-text:flex-1 @max-[19rem]:flex-1">{label}</span>
      <span className="flex min-w-0 flex-1 items-center gap-3 large-text:order-last large-text:basis-full @max-[19rem]:order-last @max-[19rem]:basis-full">
        {leading && <span className="flex shrink-0 items-center">{leading}</span>}
        <span className="min-w-0 flex-1">
          <span className="block text-base leading-5 font-semibold wrap-break-word">{value}</span>
          {note && <span className="mt-0.5 block text-sm leading-5 text-muted-foreground">{note}</span>}
        </span>
      </span>
      {open ? (
        <ChevronUp aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
      ) : (
        action && <span className="shrink-0 text-sm font-semibold text-primary-text">{action}</span>
      )}
    </>
  );
  const layout = cn(
    "flex min-h-14 w-full gap-x-3 gap-y-1 px-4 py-2 text-left large-text:flex-wrap @max-[19rem]:flex-wrap",
    note && !leading ? "items-start" : "items-center",
  );
  return (
    <div className="@container border-t border-border">
      {action && onAct ? (
        <button
          type="button"
          aria-expanded={children === undefined ? undefined : open}
          onClick={() => {
            haptics.selectionChanged();
            onAct();
          }}
          className={cn(
            layout,
            "outline-none transition-colors hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset",
          )}
        >
          {content}
        </button>
      ) : (
        <div className={layout}>{content}</div>
      )}
      {open && (
        <div
          ref={reveal}
          className="scroll-mb-4 px-4 pt-1 pb-4 duration-150 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-1"
        >
          {children}
        </div>
      )}
    </div>
  );
}
