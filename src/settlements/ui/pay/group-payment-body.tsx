import { AmountQuickAdd } from "@/expenses/ui/division/amount-quick-add";
import { GuestAvatar } from "@/people/ui/guest-avatar";
import { displayNames } from "@/people/domain/display-name";
import { cn } from "@/shared/ui/cn";
import { CurrencyInput } from "@/shared/ui/currency-input";
import { GroupAmountStatusLine } from "./group-amount-status-line";
import { GroupDirectionToggle } from "./group-direction-toggle";
import { GroupPersonPicker } from "./group-person-picker";
import type { GroupCounterpartyState } from "./use-group-payment-counterparty";
import type { GroupPaymentAmount } from "./use-group-payment-amount";
import type {
  GroupGuestReceipt,
  GroupPaymentCounterparty,
  GroupPaymentPerson,
  GroupPaymentStatus,
} from "./group-register-payment-sheet";

interface GroupPaymentBodyProps {
  guestReceipt: GroupGuestReceipt | undefined;
  currentUser: GroupPaymentPerson | undefined;
  counterparties: GroupPaymentCounterparty[];
  counterpartyState: GroupCounterpartyState;
  amountState: GroupPaymentAmount;
  capCents: number;
  capped: boolean;
  status: GroupPaymentStatus;
  errorMessage: string | undefined;
}

export function GroupPaymentBody({
  guestReceipt,
  currentUser,
  counterparties,
  counterpartyState,
  amountState,
  capCents,
  capped,
  status,
  errorMessage,
}: GroupPaymentBodyProps) {
  const { counterparty, payerIsSelf, setAllowOverpay, pickCounterparty, pickDirection } = counterpartyState;
  const { amountCents, setAmountCents, setAmountValid } = amountState;

  const people = currentUser ? [currentUser, ...counterparties] : counterparties;
  const labels = displayNames(people, { style: "full", viewerId: currentUser?.id });
  const shortLabels = displayNames(people, { style: "short", viewerId: currentUser?.id });
  const counterpartyShort = counterparty
    ? (shortLabels.get(counterparty.id) ?? counterparty.name)
    : "";
  const counterpartyFull = counterparty
    ? (labels.get(counterparty.id) ?? counterparty.name)
    : "";
  const selectedPersonIndex = counterparties.findIndex(
    (member) => member.id === counterparty?.id,
  );
  const personFocusIndex = Math.max(selectedPersonIndex, 0);

  const guestRefused = guestReceipt?.refused === true;
  const isConfirming = status === "confirming";
  const formDisabled = isConfirming || guestRefused;

  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-2 pb-3 transition-opacity keyboard:gap-3",
        isConfirming && "pointer-events-none opacity-60",
      )}
    >
      {guestReceipt ? (
        <div className="flex items-center gap-2.5">
          <GuestAvatar id={guestReceipt.id} name={guestReceipt.name} size="sm" />
          <p className="min-w-0 wrap-anywhere text-sm text-muted-foreground">
            De <span className="font-semibold text-foreground">{guestReceipt.name}</span>
          </p>
        </div>
      ) : (
        <GroupPersonPicker
          counterparties={counterparties}
          selectedId={counterparty?.id}
          labels={labels}
          shortLabels={shortLabels}
          focusIndex={personFocusIndex}
          disabled={isConfirming}
          onPick={pickCounterparty}
        />
      )}

      {counterparty && currentUser && !guestReceipt && (
        <GroupDirectionToggle
          payerIsSelf={payerIsSelf}
          currentUser={currentUser}
          counterparty={counterparty}
          counterpartyFull={counterpartyFull}
          disabled={isConfirming}
          onPick={pickDirection}
        />
      )}

      <div className="flex flex-col items-center gap-1.5 text-center">
        {guestReceipt ? (
          <label htmlFor="guest-payment-amount" className="text-sm text-muted-foreground">
            Valor recebido
          </label>
        ) : (
          <p className="max-w-full truncate text-xs text-muted-foreground">
            {payerIsSelf
              ? `Você pagou para ${counterpartyShort}`
              : `${counterpartyShort} pagou para você`}
          </p>
        )}
        <div className="flex items-baseline justify-center gap-1.5">
          <span className={cn("font-bold text-muted-foreground", guestReceipt ? "text-base fine-only:text-sm" : "text-xl")}>R$</span>
          <CurrencyInput
            id={guestReceipt ? "guest-payment-amount" : undefined}
            valueCents={amountCents}
            onChangeCents={setAmountCents}
            onValidityChange={setAmountValid}
            maxCents={capped ? capCents : undefined}
            disabled={formDisabled}
            className={cn(
              "h-12 w-40 rounded-none border-0 border-b-2 border-border bg-transparent px-1 font-bold focus-visible:border-primary focus-visible:ring-0",
              !guestReceipt && "text-4xl fine-only:text-4xl",
              amountCents === 0 && "text-muted-foreground/70",
            )}
            autoFocus={!guestReceipt}
            aria-label={guestReceipt ? undefined : "Valor do pagamento"}
            data-testid="group-payment-amount"
          />
        </div>
        {!guestRefused && (
          <GroupAmountStatusLine
            capped={capped}
            capCents={capCents}
            disabled={formDisabled}
            guestReceipt={Boolean(guestReceipt)}
            onSettleAll={() => setAmountCents(capCents)}
            onAllowOverpay={() => setAllowOverpay(true)}
            onLimitToDebt={() => setAllowOverpay(false)}
          />
        )}
      </div>

      {!(capped && capCents === 0) && (
        <div className={cn("flex justify-center keyboard:hidden", guestReceipt && "[&_button]:min-h-11")}>
          <AmountQuickAdd
            valueCents={amountCents}
            onChangeCents={setAmountCents}
            maxCents={capped ? capCents : undefined}
            disabled={formDisabled}
          />
        </div>
      )}

      {status === "error" && errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive-text"
          data-testid="group-payment-error"
        >
          {errorMessage}
        </div>
      )}
    </div>
  );
}
