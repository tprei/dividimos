import { formatBRL } from "@/shared/kernel/cents";
import { AmountChoice } from "@/shared/ui/amount-choice";
import { cn } from "@/shared/ui/cn";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import { GroupOpenAmount } from "./group-open-amount";
import type { GroupPaymentCounterparty, GroupPaymentStatus } from "./group-register-payment-sheet";
import { PaymentCounterpartyPicker } from "./payment-counterparty-picker";
import type { GroupPaymentAmount } from "./use-group-payment-amount";

interface GroupPaymentBodyProps {
  guest: boolean;
  asksWhoPaid: boolean;
  refused: boolean;
  counterparties: GroupPaymentCounterparty[];
  counterparty: GroupPaymentCounterparty | null;
  otherId: string | undefined;
  otherShortName: string;
  payerIsSelf: boolean;
  names: ReadonlyMap<string, string>;
  shortNames: ReadonlyMap<string, string>;
  amount: GroupPaymentAmount;
  status: GroupPaymentStatus;
  errorMessage: string | undefined;
  onPickCounterparty: (member: GroupPaymentCounterparty) => void;
  onPickDirection: (payerIsSelf: boolean) => void;
}

/** With nothing to settle this way, a debt the other way around is the likely mix-up. */
function nothingOwed(counterparty: GroupPaymentCounterparty | null, otherShortName: string, payerIsSelf: boolean): string {
  const reverseCents = (payerIsSelf ? counterparty?.owedToMeCents : counterparty?.owedByMeCents) ?? 0;
  if (reverseCents === 0) return "Vocês estão em dia nesse grupo.";
  return payerIsSelf
    ? `Nesse grupo, ${otherShortName} é quem te deve ${formatBRL(reverseCents)}.`
    : `Nesse grupo, você é quem deve ${formatBRL(reverseCents)} pra ${otherShortName}.`;
}

export function GroupPaymentBody({
  guest,
  asksWhoPaid,
  refused,
  counterparties,
  counterparty,
  otherId,
  otherShortName,
  payerIsSelf,
  names,
  shortNames,
  amount,
  status,
  errorMessage,
  onPickCounterparty,
  onPickDirection,
}: GroupPaymentBodyProps) {
  const { debtCents, amountCents, overpaying, uncapped, setChosenCents, setAmountValid } = amount;
  const isConfirming = status === "confirming";
  const formDisabled = isConfirming || refused;

  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pt-2 pb-3 transition-opacity keyboard:gap-3",
        isConfirming && "pointer-events-none opacity-60",
      )}
    >
      {counterparties.length > 1 && (
        <PaymentCounterpartyPicker
          people={counterparties}
          selectedId={counterparty?.id}
          onPick={onPickCounterparty}
          names={names}
          shortNames={shortNames}
          disabled={isConfirming}
        />
      )}

      {counterparty && asksWhoPaid && (
        <SegmentedControl
          aria-label="Quem pagou?"
          value={payerIsSelf ? "self" : "other"}
          options={[
            { value: "self", label: "Você pagou" },
            { value: "other", label: `${otherShortName} pagou` },
          ]}
          onChange={(value) => onPickDirection(value === "self")}
          disabled={isConfirming}
        />
      )}

      {uncapped ? (
        <GroupOpenAmount
          label={payerIsSelf ? "Valor do pagamento" : "Valor recebido"}
          cents={amountCents}
          onChange={setChosenCents}
          onValidityChange={setAmountValid}
          disabled={formDisabled}
          note={debtCents === 0 ? null : "O que passar da dívida vira crédito."}
        />
      ) : debtCents > 0 ? (
        <>
          <AmountChoice
            key={`${otherId}:${payerIsSelf}:${overpaying}`}
            maxCents={debtCents}
            valueCents={amountCents}
            onChange={setChosenCents}
            onValidityChange={setAmountValid}
            tone={payerIsSelf ? "negative" : "positive"}
            label={payerIsSelf ? "Valor do pagamento" : "Valor recebido"}
            leftLabel={payerIsSelf ? "Depois disso, faltam" : `Depois disso, ${otherShortName} ainda deve`}
            disabled={formDisabled}
          />
          {guest && overpaying && (
            <p className="text-center text-sm text-muted-foreground" data-testid="group-payment-overpay-note">
              Vai até tudo que {otherShortName} deve no grupo. Os outros acertos se ajustam sozinhos.
            </p>
          )}
        </>
      ) : (
        !refused && (
          <p className="py-2 text-center text-sm text-muted-foreground" data-testid="group-payment-settled">
            {nothingOwed(counterparty, otherShortName, payerIsSelf)}
          </p>
        )
      )}

      {status === "error" && errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive-text"
          data-testid="group-payment-error"
        >
          {errorMessage}
        </div>
      )}
    </div>
  );
}
