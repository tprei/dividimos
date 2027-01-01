import { GuestAvatar } from "@/people/ui/guest-avatar";
import type { GuestRefund } from "@/settlements/domain/guest-refund";
import { correctionTitle, refundLinesOf, type RefundLine } from "@/settlements/ui/pay/guest-refund-copy";
import { cn } from "@/shared/ui/cn";
import { ConfirmationDialog } from "@/shared/ui/confirmation-dialog";
import { Money } from "@/shared/ui/money";

/** When somebody else also has to give money back, each corrects their own part and the bill waits. */
export const CORRECT_MINE = "Corrigir minha parte";
export const CORRECTING_MINE = "Corrigindo…";

const SUM_LINE = "flex flex-wrap items-baseline gap-x-2";

export interface ReturnLine extends RefundLine {
  returns: { receiverId: string; label: string; cents: number; mine: boolean }[];
}

export function returnLinesOf(
  refunds: readonly GuestRefund[],
  viewerId: string,
  nameOf: (personId: string) => string,
): ReturnLine[] {
  return refundLinesOf(refunds, nameOf).map((line, index) => ({
    ...line,
    returns: refunds[index].returns.map(({ receiverId, cents }) => {
      const mine = receiverId === viewerId;
      return { receiverId, label: mine ? "Você devolve" : `${nameOf(receiverId)} devolve`, cents, mine };
    }),
  }));
}

export function hasOwnReturn(lines: readonly ReturnLine[]): boolean {
  return lines.some(({ returns }) => returns.some(({ mine }) => mine));
}

/** What goes back to each guest, from whom, and what their payment becomes. */
export function ReturnSums({ lines, showsPaid = true }: { lines: readonly ReturnLine[]; showsPaid?: boolean }) {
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

export interface WaitingDialogProps {
  open: boolean;
  lines: readonly ReturnLine[];
  /** Short name of somebody else who has to give money back. The bill waits for them. */
  waitsFor: string;
  onTalk: () => void;
  onCancel: () => void;
}

/** The viewer has nothing to give back, so they can only talk to whoever does. */
export function WaitingDialog({ open, lines, waitsFor, onTalk, onCancel }: WaitingDialogProps) {
  return (
    <ConfirmationDialog
      open={open}
      title={correctionTitle(lines)}
      confirmLabel={`Falar com ${waitsFor}`}
      cancelLabel="Fechar"
      tone="default"
      onConfirm={onTalk}
      onCancel={onCancel}
    >
      <ReturnSums lines={lines} showsPaid={lines.length > 1} />
    </ConfirmationDialog>
  );
}
