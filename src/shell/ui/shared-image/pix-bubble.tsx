import { ArrowRight, UserPlus } from "lucide-react";
import type { DebtRow } from "@/groups/domain/debts";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { UserAvatar } from "@/people/ui/user-avatar";
import type { PaymentMode } from "@/settlements/domain/payment-pair";
import tones from "@/settlements/ui/pix-side/pix-side.module.css";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";
import { Skeleton } from "@/shared/ui/skeleton";
import styles from "./shared-image.module.css";

const FOCUS = "outline-none focus-visible:ring-3 focus-visible:ring-ring";
const PRESS = "motion-safe:transition-transform motion-safe:active:scale-[0.97]";
const BUBBLE =
  "flex min-h-17 w-[calc(100%-2.5rem)] items-center gap-3 rounded-2xl border px-3.5 py-2.5 large-text:w-full max-[360px]:w-full";
const side = (mode: PaymentMode) =>
  mode === "pay" ? "ml-auto rounded-br-tight" : "mr-auto flex-row-reverse rounded-tl-tight";

/** Sits like a chat message: what I sent on the right, what I got on the left. The money moves along the arrow. */
export function PixBubble({
  mode,
  debt,
  name,
  onPick,
}: {
  mode: PaymentMode;
  debt: DebtRow;
  name: string;
  onPick: () => void;
}) {
  const paid = mode === "pay";
  const place = debt.isDm ? "Conversa" : debt.groupName;
  return (
    <button
      type="button"
      onClick={onPick}
      className={cn(BUBBLE, "text-left", side(mode), tones[mode], tones.tint, tones.line, FOCUS, PRESS)}
    >
      <span
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2.5 large-text:flex-col-reverse large-text:gap-1",
          paid ? "large-text:items-end" : "flex-row-reverse large-text:items-start",
        )}
      >
        <Money cents={debt.amountCents} tone={paid ? "negative" : "positive"} className={cn("shrink-0", tones.ink)} />
        <span aria-hidden="true" className={cn("flex min-w-4 flex-1 items-center large-text:hidden", tones.ink)}>
          <span className={cn("-mr-2.5 h-px flex-1", styles.rule)} />
          <ArrowRight className="size-4 shrink-0" />
        </span>
        <span className={cn("max-w-full min-w-0", paid && "text-right")}>
          <span className="block truncate text-base leading-5 font-semibold large-text:whitespace-normal">{name}</span>
          <span className="block truncate text-xs leading-4 text-muted-foreground large-text:whitespace-normal">
            {debt.counterpartyKind === "guest" ? `Convidado em ${place}` : place}
          </span>
        </span>
      </span>
      {debt.counterpartyKind === "guest" ? (
        <GuestAvatar id={debt.counterpartyId} name={debt.counterpartyName} />
      ) : (
        <UserAvatar
          id={debt.counterpartyId}
          name={debt.counterpartyName}
          avatarUrl={debt.counterpartyAvatarUrl}
          size="md"
        />
      )}
    </button>
  );
}

export function PixBubbleSkeleton({ mode }: { mode: PaymentMode }) {
  return (
    <div className={cn(BUBBLE, "border-border bg-card", side(mode))}>
      <Skeleton className="h-5 w-18" />
      <span className="flex-1" />
      <span className="space-y-1.5">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-3 w-24" />
      </span>
      <Skeleton className="size-11 rounded-full" />
    </div>
  );
}

export function SomeoneElse({ mode, onPick }: { mode: PaymentMode; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      className={cn(
        "flex min-h-14 w-fit items-center gap-3 rounded-2xl px-3.5 text-base font-semibold",
        mode === "pay" ? "ml-auto" : "mr-auto flex-row-reverse",
        FOCUS,
        PRESS,
      )}
    >
      Outra pessoa
      <span className="flex size-11 shrink-0 items-center justify-center rounded-full border border-dashed border-muted-foreground/60 text-primary-text">
        <UserPlus aria-hidden="true" className="size-4.5" />
      </span>
    </button>
  );
}
