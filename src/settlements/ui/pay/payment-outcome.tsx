"use client";

import { motion } from "framer-motion";
import { SuccessPanel } from "@/settlements/ui/success-panel";
import { AnimatedCheckmark } from "@/shared/ui/animated-checkmark";
import { popIn } from "@/shared/ui/animations";
import { Button } from "@/shared/ui/button";
import { Celebration } from "@/shared/ui/celebration";
import { DialogTitle } from "@/shared/ui/dialog";
import { Miniature } from "@/shared/ui/miniature";
import { Money } from "@/shared/ui/money";

const OUTCOME_CLASS =
  "relative flex min-h-0 flex-1 flex-col items-center overflow-y-auto overscroll-contain px-6 py-4 text-center";

function CloseButton({ onClose }: { onClose: () => void }) {
  return (
    <Button variant="outline" size="lg" onClick={onClose} className="mt-6">
      Fechar
    </Button>
  );
}

function Name({ children }: { children: string }) {
  return <span className="font-medium text-foreground">{children}</span>;
}

/** The payment the person just registered. It closes by itself. */
export function PaymentRegistered({
  cents,
  name,
  received,
  onClose,
}: {
  cents: number;
  name: string;
  received: boolean;
  onClose: () => void;
}) {
  return (
    <SuccessPanel variants={popIn} onClose={onClose} className={OUTCOME_CLASS}>
      {received ? (
        <Miniature kind="cofrinho" sound="cofrinho" className="[--size:9rem]" />
      ) : (
        <Celebration kind="moeda" className="[--size:8rem]" />
      )}
      <DialogTitle className="mt-2 text-xl">Pagamento registrado</DialogTitle>
      <Money cents={cents} size="lg" tone="positive" className="mt-2" />
      <p className="mt-1 text-sm text-muted-foreground">
        {received ? "de" : "para"} <Name>{name}</Name>
      </p>
      <CloseButton onClose={onClose} />
    </SuccessPanel>
  );
}

export function BillChanged({ name, onClose }: { name: string; onClose: () => void }) {
  return (
    <motion.div variants={popIn} initial="hidden" animate="visible" exit="exit" className={OUTCOME_CLASS}>
      <DialogTitle className="mt-5 text-xl">Esta conta mudou</DialogTitle>
      <p className="mt-1 text-sm text-muted-foreground">
        O valor que você abriu não está mais pendente com <Name>{name}</Name>. Confira no grupo antes de continuar.
      </p>
      <CloseButton onClose={onClose} />
    </motion.div>
  );
}

/** The debt went away while the dialog was open, for example because the other person registered it. */
export function NothingPending({
  name,
  reverseCents,
  collecting,
  onClose,
}: {
  name: string;
  /** What the pair owes the other way around by now. */
  reverseCents: number;
  collecting: boolean;
  onClose: () => void;
}) {
  return (
    <motion.div variants={popIn} initial="hidden" animate="visible" exit="exit" className={OUTCOME_CLASS}>
      <AnimatedCheckmark size={72} className="text-success-text" />
      <DialogTitle className="mt-5 text-xl">Tudo certo!</DialogTitle>
      <p className="mt-1 text-sm text-muted-foreground">
        Não há nada pendente com <Name>{name}</Name> agora.
      </p>
      {reverseCents > 0 && (
        <p className="mt-1 text-sm text-muted-foreground">
          {collecting ? (
            <>
              Agora é você quem deve <Money cents={reverseCents} size="sm" /> a <Name>{name}</Name>.
            </>
          ) : (
            <>
              Agora é <Name>{name}</Name> quem te deve <Money cents={reverseCents} size="sm" />.
            </>
          )}
        </p>
      )}
      <CloseButton onClose={onClose} />
    </motion.div>
  );
}
