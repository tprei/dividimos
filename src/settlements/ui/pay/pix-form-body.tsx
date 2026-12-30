import { firstNameOf } from "@/people/domain/display-name";
import { UserAvatar } from "@/people/ui/user-avatar";
import type { PaymentMode } from "@/settlements/domain/payment-pair";
import { formatBRL } from "@/shared/kernel/cents";
import { AmountChoice } from "@/shared/ui/amount-choice";
import { DialogTitle } from "@/shared/ui/dialog";
import { Money } from "@/shared/ui/money";
import { QrCard } from "@/shared/ui/qr-card";
import { useAppStore } from "@/store/app-store";
import { PixCodeNotice } from "./pix-code-notice";
import type { PixCodeFailure, PixCodeState } from "./use-pix-code";

interface PixFormBodyProps {
  mode: PaymentMode;
  counterpartyId: string;
  recipientName: string;
  counterpartyAvatarUrl?: string | null;
  showsQr: boolean;
  pix: PixCodeState;
  failure: PixCodeFailure | null;
  cents: number;
  maxCents: number;
  amountLocked: boolean;
  onChangeAmount: (cents: number) => void;
  onValidityChange: (valid: boolean) => void;
  onRetry: () => void;
}

export function PixFormBody({
  mode,
  counterpartyId,
  recipientName,
  counterpartyAvatarUrl,
  showsQr,
  pix,
  failure,
  cents,
  maxCents,
  amountLocked,
  onChangeAmount,
  onValidityChange,
  onRetry,
}: PixFormBodyProps) {
  const me = useAppStore((state) => state.me);
  const collecting = mode === "collect";
  return (
    <div
      data-testid="pix-qr-body"
      className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pt-4 pb-3 compact:pt-3 compact:pb-2"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pr-10">
        <UserAvatar id={counterpartyId} name={recipientName} avatarUrl={counterpartyAvatarUrl} size="md" />
        <DialogTitle
          className="line-clamp-3 min-w-0 flex-1 basis-32 text-lg leading-tight wrap-anywhere"
          title={recipientName}
        >
          {collecting ? "Cobrar" : "Pagar"} {recipientName}
        </DialogTitle>
      </div>
      {showsQr ? (
        <QrCard
          value={pix.status === "ready" ? pix.code : null}
          label={`QR Pix de ${formatBRL(cents)}`}
          face={
            collecting ? (
              me && <UserAvatar id={me.id} name={me.name} avatarUrl={me.avatarUrl} size="sm" />
            ) : (
              <UserAvatar id={counterpartyId} name={recipientName} avatarUrl={counterpartyAvatarUrl} size="sm" />
            )
          }
          title={collecting && me ? me.name : recipientName}
          detail={<Money cents={cents} size="sm" />}
        />
      ) : (
        <AmountChoice
          maxCents={maxCents}
          valueCents={cents}
          onChange={onChangeAmount}
          onValidityChange={onValidityChange}
          tone={collecting ? "positive" : "negative"}
          label="Valor do pagamento"
          leftLabel={collecting ? `Depois disso, ${firstNameOf(recipientName)} ainda deve` : "Depois disso, faltam"}
          disabled={amountLocked}
        />
      )}
      {failure && <PixCodeNotice failure={failure} recipientName={recipientName} onRetry={onRetry} />}
    </div>
  );
}
