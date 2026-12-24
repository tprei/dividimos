import { AnimatedCheckmark } from "@/shared/ui/animated-checkmark";
import { Button } from "@/shared/ui/button";
import { DialogTitle } from "@/shared/ui/dialog";
import { Money } from "@/shared/ui/money";
import type { PaymentMode } from "@/settlements/domain/payment-pair";

interface PixSettledViewProps {
  mode: PaymentMode;
  recipientName: string;
  reverseCapCents: number;
  onClose: () => void;
}

export function PixSettledView({ mode, recipientName, reverseCapCents, onClose }: PixSettledViewProps) {
  return (
    <>
      <AnimatedCheckmark size={72} className="text-success" />

      <DialogTitle className="mt-5 text-xl">Tudo certo!</DialogTitle>

      <p className="mt-1 text-center text-sm text-muted-foreground">
        Não há nada pendente com{" "}
        <span className="font-medium text-foreground">{recipientName}</span> agora.
      </p>

      {reverseCapCents > 0 && (
        <p className="mt-1 text-center text-sm text-muted-foreground">
          {mode === "pay" ? (
            <>
              Agora é{" "}
              <span className="font-medium text-foreground">{recipientName}</span> quem te
              deve <Money cents={reverseCapCents} size="sm" />.
            </>
          ) : (
            <>
              Agora é você quem deve <Money cents={reverseCapCents} size="sm" /> a{" "}
              <span className="font-medium text-foreground">{recipientName}</span>.
            </>
          )}
        </p>
      )}

      <div className="mt-6">
        <Button variant="outline" size="lg" onClick={onClose} className="gap-2">
          Fechar
        </Button>
      </div>
    </>
  );
}
