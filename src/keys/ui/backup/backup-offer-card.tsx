"use client";

import { useId, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Check, Info, KeyRound, ShieldCheck } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { haptics } from "@/shared/device/haptics";
import { fade, popIn } from "@/shared/ui/animations";

export type BackupOfferState = "idle" | "busy" | "done" | "error";

export interface BackupOfferCardProps {
  state: BackupOfferState;
  onCreate: () => void;
  onDismiss: () => void;
}

export function BackupOfferCard({ state, onCreate, onDismiss }: BackupOfferCardProps): React.JSX.Element {
  const reducedMotion = useReducedMotion();
  const entrance = reducedMotion ? fade : popIn;
  const [skipped, setSkipped] = useState(false);
  const titleId = useId();
  const showSkipNote = skipped && state === "idle";
  const view = state === "done" ? "done" : showSkipNote ? "skipped" : "offer";

  const create = () => {
    haptics.tap();
    onCreate();
  };

  return (
    <AnimatePresence mode="wait" initial={false}>
      {view === "skipped" && (
        <motion.div
          key="skipped"
          variants={entrance}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="flex items-start gap-2 rounded-2xl bg-muted px-3 py-2.5 text-sm leading-relaxed text-muted-foreground"
        >
          <Info aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <p className="min-w-0 flex-1">
            Sem backup, se perder o celular, só seus grupos podem liberar suas contas. O que só você via não volta.{" "}
            <Button type="button" variant="link" className="inline h-auto px-0 align-baseline" onClick={create}>
              Criar chave de acesso
            </Button>
          </p>
        </motion.div>
      )}

      {view === "done" && (
        <motion.div
          key="done"
          role="status"
          variants={entrance}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="flex items-center gap-3 rounded-2xl border border-success/25 bg-success/10 p-4 text-success-text"
        >
          <Check aria-hidden="true" className="size-5 shrink-0" strokeWidth={2.5} />
          <p className="text-sm font-semibold">
            Chave de acesso criada. Se perder o celular, você desbloqueia suas contas com ela.
          </p>
        </motion.div>
      )}

      {view === "offer" && (
        <motion.section
          key="offer"
          aria-labelledby={titleId}
          aria-busy={state === "busy"}
          variants={entrance}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="rounded-2xl border bg-card p-4"
        >
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary-text">
              <ShieldCheck aria-hidden="true" className="size-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <h2 id={titleId} className="text-base font-semibold">
                Proteja suas contas
              </h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Com uma chave de acesso, você recupera suas contas se perder o celular.
              </p>
            </div>
          </div>
          {state === "error" && (
            <p role="alert" className="mt-3 text-sm leading-relaxed text-destructive-text">
              Não deu para criar a chave de acesso.
            </p>
          )}
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row">
            <Button
              type="button"
              variant="ghost"
              size="lg"
              className="text-sm text-muted-foreground hover:text-foreground"
              disabled={state === "busy"}
              onClick={() => {
                setSkipped(true);
                onDismiss();
              }}
            >
              Agora não
            </Button>
            <Button
              type="button"
              size="lg"
              className="gap-2 text-sm sm:flex-1"
              pending={state === "busy"}
              pendingLabel="Criando…"
              onClick={create}
            >
              <KeyRound aria-hidden="true" />
              {state === "error" ? "Tentar novamente" : "Criar chave de acesso"}
            </Button>
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
}
