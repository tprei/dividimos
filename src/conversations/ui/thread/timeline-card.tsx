"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { EventLines, type EventLinesProps } from "@/conversations/ui/thread/event-lines";
import { haptics } from "@/shared/device/haptics";
import { cn } from "@/shared/ui/cn";

const tones = {
  bill: "border-dashed border-border bg-card",
  payment: "border-success/30 bg-success/10",
  change: "border-info-text/25 bg-info-text/8",
  room: "border-primary/40 bg-primary/10",
  gone: "border-dashed border-border",
};

export type TimelineCardProps = Omit<EventLinesProps, "children"> & {
  tone: keyof typeof tones;
  /** Under the lines: an action that takes the whole width. */
  footer?: ReactNode;
  "data-testid"?: string;
} & (
    | { href: string; onOpen?: never }
    | { href?: never; onOpen: (anchor: HTMLElement) => void }
    | { href?: never; onOpen?: never }
  );

const TAPPABLE =
  "outline-none focus-visible:ring-3 focus-visible:ring-ring/50 motion-safe:transition-transform motion-safe:active:scale-[0.98]";

/** One thing that happened to the money in a chat. The color says what kind. */
export function TimelineCard({ tone, footer, href, onOpen, "data-testid": testId, ...lines }: TimelineCardProps) {
  const className = cn(
    "flex min-h-11 w-full flex-col justify-center rounded-panel border px-3 py-2 text-left",
    tones[tone],
    (href !== undefined || onOpen) && TAPPABLE,
  );
  const content = (
    <>
      <EventLines {...lines} />
      {footer != null && <div className="mt-2">{footer}</div>}
    </>
  );
  if (href !== undefined)
    return (
      <Link href={href} data-testid={testId} className={className}>
        {content}
      </Link>
    );
  if (onOpen) {
    return (
      <button
        type="button"
        data-testid={testId}
        className={className}
        onClick={(event) => {
          haptics.tap();
          onOpen(event.currentTarget);
        }}
      >
        {content}
      </button>
    );
  }
  return (
    <div data-testid={testId} className={className}>
      {content}
    </div>
  );
}
