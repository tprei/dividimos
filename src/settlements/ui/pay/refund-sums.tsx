import { GuestAvatar } from "@/people/ui/guest-avatar";
import type { RefundLine } from "@/settlements/ui/pay/guest-refund-copy";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

const SUM_LINE = "flex flex-wrap items-baseline gap-x-2";

export interface RefundSumsProps {
  lines: readonly RefundLine[];
  /** False when the title above already says what was paid. */
  showsPaid?: boolean;
}

/** What goes back to each guest, from whom, and what their payment becomes. */
export function RefundSums({ lines, showsPaid = true }: RefundSumsProps) {
  return (
    <ul className="space-y-4">
      {lines.map(({ guestId, name, paidCents, returns }) => {
        const keptCents = returns.reduce((left, { cents }) => left - cents, paidCents);
        return (
          <li key={guestId}>
            <dl className="space-y-1.5 text-base leading-6">
              {showsPaid && (
                <div className={cn(SUM_LINE, "items-center")}>
                  <dt className="flex max-w-full items-center gap-2">
                    <GuestAvatar id={guestId} name={name} size="xs" />
                    <span className="min-w-0 wrap-break-word">{name} já pagou</span>
                  </dt>
                  <dd className="ml-auto">
                    <Money cents={paidCents} className="font-normal" />
                  </dd>
                </div>
              )}
              {returns.map(({ receiverId, label, cents, mine }) => (
                <div key={receiverId} className={cn(SUM_LINE, mine && "font-bold")}>
                  <dt className="min-w-0 wrap-break-word">{label}</dt>
                  <dd className="ml-auto">
                    <Money
                      cents={cents}
                      tone={mine ? "negative" : "neutral"}
                      className={mine ? "font-bold" : "font-normal"}
                    />
                  </dd>
                </div>
              ))}
              {keptCents > 0 && (
                <div className={SUM_LINE}>
                  <dt>Pagamento fica em</dt>
                  <dd className="ml-auto">
                    <Money cents={keptCents} className="font-normal" />
                  </dd>
                </div>
              )}
            </dl>
          </li>
        );
      })}
    </ul>
  );
}
