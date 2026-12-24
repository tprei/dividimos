import { formatBRL } from "@/shared/kernel/cents";

export function GroupAmountStatusLine({
  capped,
  capCents,
  disabled,
  guestReceipt,
  onSettleAll,
  onAllowOverpay,
  onLimitToDebt,
}: {
  capped: boolean;
  capCents: number;
  disabled: boolean;
  guestReceipt: boolean;
  onSettleAll: () => void;
  onAllowOverpay: () => void;
  onLimitToDebt: () => void;
}) {
  const link =
    "-my-1.5 inline-flex h-11 items-center px-1 text-xs font-semibold text-primary-text underline-offset-2 hover:underline disabled:opacity-50";

  if (!capped) {
    return (
      <div className="flex flex-wrap items-center justify-center gap-x-1 text-xs" data-testid="group-payment-overpay-note">
        <span className="text-muted-foreground">
          {guestReceipt
            ? "Se passar do que o convidado deve no grupo, a diferença vira crédito pra ele."
            : "Sem limite: o que passar da dívida vira crédito."}
        </span>{" "}
        <button
          type="button"
          onClick={onLimitToDebt}
          disabled={disabled}
          className={link}
          data-testid="group-payment-limit-to-debt"
        >
          Limitar à dívida
        </button>
      </div>
    );
  }

  if (capCents === 0) {
    return (
      <div className="flex flex-wrap items-center justify-center gap-x-1 text-xs">
        <span className="text-muted-foreground" data-testid="group-payment-settled">
          Vocês estão em dia nesse grupo.
        </span>
        <button
          type="button"
          onClick={onAllowOverpay}
          disabled={disabled}
          className={link}
          data-testid="group-payment-allow-overpay"
        >
          Registrar pagamento mesmo assim
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-center gap-3 text-xs">
      <span className="text-muted-foreground tabular-nums">Dívida: {formatBRL(capCents)}</span>
      <button
        type="button"
        onClick={onSettleAll}
        disabled={disabled}
        className={link}
        data-testid="group-payment-settle-all"
      >
        Quitar tudo
      </button>
      <button
        type="button"
        onClick={onAllowOverpay}
        disabled={disabled}
        className={link}
        data-testid="group-payment-allow-overpay"
      >
        {guestReceipt ? "Recebi a mais" : "Outro valor"}
      </button>
    </div>
  );
}
