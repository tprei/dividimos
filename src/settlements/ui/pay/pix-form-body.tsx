import { cn } from "@/shared/ui/cn";
import type { PaymentMode } from "@/settlements/domain/payment-pair";
import { PixAmountSection } from "./pix-amount-section";
import { PixPayeeHeader } from "./pix-payee-header";
import { PixQrRegion } from "./pix-qr-region";
import type { PixQrCode } from "./use-pix-qr-code";
import type { PixSession } from "./use-pix-session";

interface PixFormBodyProps {
  mode: PaymentMode;
  counterpartyId: string;
  recipientName: string;
  counterpartyAvatarUrl?: string | null;
  session: PixSession;
  qr: PixQrCode;
}

export function PixFormBody({
  mode,
  counterpartyId,
  recipientName,
  counterpartyAvatarUrl,
  session,
  qr,
}: PixFormBodyProps) {
  const showsQr = Boolean(qr.copiaECola) && (qr.showPayQr || mode === "collect");
  return (
    <div className="flex-1 overflow-y-auto min-h-0 px-4 pt-4 pb-3 overscroll-contain" data-testid="pix-qr-body">
      <PixPayeeHeader
        mode={mode}
        counterpartyId={counterpartyId}
        recipientName={recipientName}
        counterpartyAvatarUrl={counterpartyAvatarUrl}
      />
      <div className={cn(showsQr && "compact:flex compact:items-center compact:gap-3")}>
        <PixAmountSection session={session} qr={qr} mode={mode} />
        <PixQrRegion
          showsQr={showsQr}
          qr={qr}
          recipientName={recipientName}
          qrAmountCents={session.qrAmountCents}
        />
      </div>
    </div>
  );
}
