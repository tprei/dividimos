import type { ComponentProps, ReactNode } from "react";
import { Money, type MoneyProps } from "@/shared/ui/money";
import { Skeleton } from "@/shared/ui/skeleton";
import { SectionCard } from "@/shared/ui/section-card";
import { cn } from "@/shared/ui/cn";

export interface AmountHeroDetail {
  label: string;
  value: ReactNode;
}

export interface AmountHeroCardProps extends Omit<ComponentProps<"div">, "children"> {
  /** Muted line above the amount ("Sua parte", "Seu saldo"). */
  label: ReactNode;
  /** Null while the amount isn't known: the amount and detail values hold their shape, never a zero. */
  cents: number | null;
  /** With `cents={null}`, animates the placeholders; otherwise they hold still. */
  loading?: boolean;
  tone?: MoneyProps["tone"];
  /** Context above the label, e.g. the bill it belongs to. */
  eyebrow?: ReactNode;
  /** Compact facts under a divider; two or three read best on a phone, and four go in two rows. */
  details?: AmountHeroDetail[];
  headerAction?: ReactNode;
  /** The one thing to do about this amount, beside it. */
  action?: ReactNode;
  footer?: ReactNode;
}

const DETAIL_COLUMNS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-3 max-[360px]:grid-cols-2 large-text:grid-cols-2",
  4: "grid-cols-2",
};

/**
 * The one "how much is mine" card: soft mesh surface, muted label, big
 * tabular amount in its semantic tone, then an optional row of small facts.
 * Pass `role="region"` and an `aria-label` when the card is a landmark.
 */
export function AmountHeroCard({
  label,
  cents,
  loading = false,
  tone = "neutral",
  eyebrow,
  details = [],
  headerAction,
  action,
  footer,
  className,
  ...props
}: AmountHeroCardProps) {
  const placeholder = loading ? "shimmer" : "static";
  const summary = (
    <>
      <p className="text-sm font-semibold text-muted-foreground">{label}</p>
      {cents === null ? (
        <span aria-hidden="true" className="mt-2 flex h-[1.25em] items-center text-4xl">
          <Skeleton variant={placeholder} className="h-9 w-44 max-w-full" />
        </span>
      ) : (
        <span className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <Money
            cents={cents}
            size="hero"
            tone={tone}
            className="leading-tight large-text:text-3xl large-text:max-[360px]:text-xl"
          />
          {action}
        </span>
      )}
    </>
  );

  return (
    <SectionCard {...props} className={cn("gradient-mesh p-5", className)}>
      {eyebrow && <div className="mb-3 flex min-w-0 items-center gap-2 text-sm text-muted-foreground">{eyebrow}</div>}
      {headerAction ? (
        <div className="flex flex-wrap-reverse items-end gap-x-3">
          <div className="flex-1">{summary}</div>
          <div className="-mt-1.5 -mr-1.5 ml-auto shrink-0">{headerAction}</div>
        </div>
      ) : (
        summary
      )}
      {details.length > 0 && (
        <dl
          className={cn(
            "mt-4 grid gap-3 border-t border-border pt-3",
            DETAIL_COLUMNS[Math.min(details.length, 4)],
            "large-text:max-[360px]:grid-cols-1",
          )}
        >
          {details.map((detail) => (
            <div key={detail.label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{detail.label}</dt>
              <dd className="truncate text-sm font-semibold tabular-nums">
                {cents === null ? (
                  <span aria-hidden="true" className="flex h-5 items-center">
                    <Skeleton variant={placeholder} className="h-4 w-20 max-w-full" />
                  </span>
                ) : (
                  detail.value
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {footer && <div className="mt-4 empty:hidden">{footer}</div>}
    </SectionCard>
  );
}
