import Link from "next/link";
import { MONEY_READ_LABEL, MoneyReadState } from "@/groups/ui/money-read-state";
import type { BillPaymentState } from "@/settlements/domain/bill-payment";
import { formatBRL } from "@/shared/kernel/cents";
import { BrandMark } from "@/shared/ui/brand-mark";
import { Button, buttonVariants } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { Skeleton } from "@/shared/ui/skeleton";

export interface BillPaymentBlockProps {
  state: BillPaymentState | { kind: "loading" | "locked" | "error" };
  nameOf: (userId: string) => string;
  groupHref: string;
  retrying: boolean;
  onRetry: () => void;
  onStart: (anchor: HTMLElement) => void;
}

type OpenState = Extract<BillPaymentState, { kind: "open" }>;

const BOX = "h-auto min-h-12 w-full py-2 text-base leading-tight font-semibold text-balance whitespace-normal tabular-nums";
const LINE = "flex min-h-12 items-center justify-center gap-2 text-center text-base font-semibold";

function buttonLabel({ direction, debts }: OpenState, nameOf: (userId: string) => string): string {
  if (debts.length > 1) return `Cobrar de ${debts.length} pessoas`;
  const [{ amountCents, counterpartyId }] = debts;
  const amount = formatBRL(amountCents);
  const name = nameOf(counterpartyId);
  return direction === "owes" ? `Pagar ${amount} pra ${name}` : `Cobrar ${amount} de ${name}`;
}

export function BillPaymentSkeleton() {
  return (
    <div role="status" aria-label={MONEY_READ_LABEL.loading}>
      <Skeleton className="h-12 w-full rounded-panel" />
    </div>
  );
}

export function BillPaymentBlock({ state, nameOf, groupHref, retrying, onRetry, onStart }: BillPaymentBlockProps) {
  switch (state.kind) {
    case "loading":
      return <BillPaymentSkeleton />;
    case "locked":
    case "error":
      return (
        <div className="flex min-h-12 items-center justify-center">
          <MoneyReadState variant="inline" status={state.kind} onRetry={onRetry} retrying={retrying} />
        </div>
      );
    case "even":
      return (
        <p className={LINE}>
          <BrandMark state="even" className="size-6" />
          Vocês estão quites
        </p>
      );
    case "group":
      return (
        <Link href={groupHref} className={cn(buttonVariants({ variant: "outline" }), BOX)}>
          Acertar no grupo
        </Link>
      );
    case "open":
      return (
        <Button className={BOX} onClick={(event) => onStart(event.currentTarget)}>
          {buttonLabel(state, nameOf)}
        </Button>
      );
  }
}
