import { GuestAvatar } from "@/people/ui/guest-avatar";
import { refundNote, type RefundLine } from "@/settlements/ui/pay/guest-refund-copy";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";

const SUM_LINE = "flex flex-wrap items-baseline gap-x-2";

export interface RefundSumsProps {
  lines: readonly RefundLine[];
  /** False when the title above already says what was paid. */
  showsPaid?: boolean;
}

/** What the viewer gives back to each guest, and where the part that somebody else received goes. */
export function RefundSums({ lines, showsPaid = true }: RefundSumsProps) {
  const note = refundNote(lines);
  return (
    <div className="space-y-2.5">
      <ul className="space-y-4">
        {lines.map(({ guestId, name, paidCents, refundCents, beyondReceivedCents }) => {
          const keptCents = paidCents - refundCents;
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
                <div className={cn(SUM_LINE, "font-bold")}>
                  <dt>Você devolve</dt>
                  <dd className="ml-auto">
                    <Money cents={refundCents} tone="negative" className="font-bold" />
                  </dd>
                </div>
                {beyondReceivedCents === 0 && keptCents > 0 && (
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
      {note && <p className="text-sm leading-relaxed text-pretty text-muted-foreground">{note}</p>}
    </div>
  );
}
