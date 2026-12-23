"use client";

import { motion } from "framer-motion";
import type { ReactNode } from "react";
import { AnimatedCheckmark } from "@/components/shared/animated-checkmark";
import { Celebration } from "@/components/shared/celebration";
import { Money } from "@/components/shared/money";
import { Button } from "@/components/ui/button";
import { DialogTitle } from "@/components/ui/dialog";
import { popIn } from "@/lib/animations";

function Outcome({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  return (
    <motion.div
      variants={popIn} initial="hidden" animate="visible" exit="exit"
      className="relative flex min-h-0 flex-1 flex-col items-center overflow-y-auto overscroll-contain px-6 py-4 text-center"
    >
      {children}
      <Button variant="outline" size="lg" onClick={onClose} className="mt-6">Fechar</Button>
    </motion.div>
  );
}

function Name({ children }: { children: string }) {
  return <span className="font-medium text-foreground">{children}</span>;
}

/** The payment the person just registered. */
export function PaymentRegistered({ cents, name, received, onClose }: {
  cents: number;
  name: string;
  received: boolean;
  onClose: () => void;
}) {
  return (
    <Outcome onClose={onClose}>
      <Celebration kind="moeda" className="[--size:8rem]" />
      <DialogTitle className="mt-2 text-xl">Pagamento registrado</DialogTitle>
      <Money cents={cents} size="lg" tone="positive" className="mt-2" />
      <p className="mt-1 text-sm text-muted-foreground">{received ? "de" : "para"} <Name>{name}</Name></p>
    </Outcome>
  );
}

/** The debt went away while the dialog was open, for example because the other person registered it. */
export function NothingPending({ name, reverseCents, collecting, onClose }: {
  name: string;
  /** What the pair owes the other way around by now. */
  reverseCents: number;
  collecting: boolean;
  onClose: () => void;
}) {
  return (
    <Outcome onClose={onClose}>
      <AnimatedCheckmark size={72} className="text-success-text" />
      <DialogTitle className="mt-5 text-xl">Tudo certo!</DialogTitle>
      <p className="mt-1 text-sm text-muted-foreground">Não há nada pendente com <Name>{name}</Name> agora.</p>
      {reverseCents > 0 && (
        <p className="mt-1 text-sm text-muted-foreground">
          {collecting
            ? <>Agora é você quem deve <Money cents={reverseCents} size="sm" /> a <Name>{name}</Name>.</>
            : <>Agora é <Name>{name}</Name> quem te deve <Money cents={reverseCents} size="sm" />.</>}
        </p>
      )}
    </Outcome>
  );
}
