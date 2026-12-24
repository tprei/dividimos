import { Button } from "@/shared/ui/button";
import { Celebration } from "@/shared/ui/celebration";
import { DialogTitle } from "@/shared/ui/dialog";
import { Money } from "@/shared/ui/money";
import type { PaymentMode } from "@/settlements/domain/payment-pair";

interface PixSuccessViewProps {
  mode: PaymentMode;
  recipientName: string;
  settledAmountCents: number;
  onClose: () => void;
}

export function PixSuccessView({ mode, recipientName, settledAmountCents, onClose }: PixSuccessViewProps) {
  return (
    <>
      <Celebration kind="moeda" className="[--size:8rem]" />

      <DialogTitle className="mt-2 text-xl">Pagamento registrado</DialogTitle>
      <Money cents={settledAmountCents} size="lg" tone="positive" className="mt-2" />

      <p className="mt-1 text-sm text-muted-foreground">
        {mode === "collect" ? "de" : "para"}{" "}
        <span className="font-medium text-foreground">{recipientName}</span>
      </p>

      <div className="mt-6">
        <Button variant="outline" size="lg" onClick={onClose} className="gap-2">
          Fechar
        </Button>
      </div>
    </>
  );
}
