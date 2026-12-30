"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/shared/ui/cn";

interface ListRowContentProps {
  leading?: ReactNode;
  title: string;
  subtitle?: string;
  /** Right side of the title line, on its own so the title keeps its width. */
  amount?: ReactNode;
  /** Right side of the subtitle line. */
  note?: ReactNode;
  meta?: ReactNode;
  trailing?: ReactNode;
  trailingAlign?: "start" | "center";
  footer?: ReactNode;
  className?: string;
}

export type ListRowProps = ListRowContentProps &
  (
    | { href: string; onClick?: () => void; disabled?: never }
    | { href?: never; onClick: () => void; disabled?: boolean }
    | { href?: never; onClick?: never; disabled?: never }
  );

// Each line cuts its own text only. With large text the right side wraps under it.
const LINE = "flex items-baseline justify-between gap-x-3 large-text:flex-wrap";
const LINE_TEXT = "min-w-0 flex-1 truncate large-text:max-w-full large-text:flex-initial";

export function ListRow({
  leading,
  title,
  subtitle,
  amount,
  note,
  meta,
  trailing,
  trailingAlign = "start",
  footer,
  className,
  href,
  onClick,
  disabled,
}: ListRowProps) {
  const classes = cn(
    "flex min-h-11 w-full flex-col justify-center px-3 py-2.5 text-left",
    (href !== undefined || onClick) &&
      "outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring motion-safe:transition-transform motion-safe:active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50",
    className,
  );
  const content = (
    <>
      <span className="flex w-full items-center gap-3 large-text:max-[360px]:flex-wrap large-text:max-[360px]:gap-y-1">
        {leading && <span className="flex shrink-0 items-center large-text:self-start">{leading}</span>}
        <span className="min-w-0 flex-1 large-text:max-[360px]:order-last large-text:max-[360px]:basis-full">
          <span className={LINE}>
            <span title={title} className={cn(LINE_TEXT, "text-base leading-5 font-semibold")}>
              {title}
            </span>
            {amount != null && <span className="shrink-0">{amount}</span>}
          </span>
          {(subtitle || note != null) && (
            <span className={cn(LINE, "text-xs leading-4 text-muted-foreground")}>
              <span title={subtitle} className={LINE_TEXT}>
                {subtitle}
              </span>
              {note != null && <span className="shrink-0 tabular-nums">{note}</span>}
            </span>
          )}
        </span>
        {meta != null && (
          <span className="shrink-0 self-start text-xs leading-5 tabular-nums text-muted-foreground">{meta}</span>
        )}
        {trailing != null && (
          <span
            className={cn(
              "flex min-h-5 shrink-0 items-center gap-2",
              trailingAlign === "center" ? "self-center" : "self-start",
              "large-text:max-[360px]:ml-auto",
            )}
          >
            {trailing}
          </span>
        )}
      </span>
      {footer != null && <span className="block w-full pt-1">{footer}</span>}
    </>
  );
  if (href !== undefined)
    return (
      <Link href={href} onClick={onClick} data-slot="list-row" className={classes}>
        {content}
      </Link>
    );
  if (onClick)
    return (
      <button type="button" disabled={disabled} onClick={onClick} data-slot="list-row" className={classes}>
        {content}
      </button>
    );
  return (
    <div data-slot="list-row" className={classes}>
      {content}
    </div>
  );
}
