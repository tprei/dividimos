import type { GroupPaymentCounterparty, GroupPaymentPerson } from "./group-register-payment-sheet";
import { DirectionOption } from "./group-direction-option";

interface GroupDirectionToggleProps {
  payerIsSelf: boolean;
  currentUser: GroupPaymentPerson;
  counterparty: GroupPaymentCounterparty;
  counterpartyFull: string;
  disabled: boolean;
  onPick: (next: boolean) => void;
}

export function GroupDirectionToggle({
  payerIsSelf,
  currentUser,
  counterparty,
  counterpartyFull,
  disabled,
  onPick,
}: GroupDirectionToggleProps) {
  return (
    <div
      role="radiogroup"
      aria-label="Quem pagou?"
      className="grid grid-cols-2 gap-1 rounded-xl bg-muted/60 p-1"
    >
      <DirectionOption
        selected={payerIsSelf}
        disabled={disabled}
        onSelect={() => onPick(true)}
        onRadioNav={(index) => onPick(index === 0)}
        label={`Você pagou para ${counterpartyFull}`}
        from={currentUser}
        to={counterparty}
        testId="group-payment-payer-self"
      />
      <DirectionOption
        selected={!payerIsSelf}
        disabled={disabled}
        onSelect={() => onPick(false)}
        onRadioNav={(index) => onPick(index === 0)}
        label={`${counterpartyFull} pagou para você`}
        from={counterparty}
        to={currentUser}
        testId="group-payment-payer-other"
      />
    </div>
  );
}
