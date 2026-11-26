"use client";

import { motion, useReducedMotion } from "framer-motion";
import { Lock } from "lucide-react";
import { springs } from "@/lib/animations";

export interface LockedGroupNoticeProps {
  variant?: "full" | "row";
}

export const LOCKED_GROUP_TITLE = "Aguardando alguém do grupo abrir o app";

export function LockedGroupNotice({ variant = "full" }: LockedGroupNoticeProps): React.JSX.Element {
  const reducedMotion = useReducedMotion();

  if (variant === "row") {
    return (
      <span title={LOCKED_GROUP_TITLE} className="flex flex-col items-end gap-1 text-muted-foreground">
        <span aria-hidden="true" className="flex items-center gap-0.5 text-xs leading-5 font-semibold tracking-tight whitespace-nowrap">
          <Lock className="size-3 shrink-0" />
          Aguardando
        </span>
        <span aria-hidden="true" className="text-xs whitespace-nowrap">o grupo</span>
        <span className="sr-only">{LOCKED_GROUP_TITLE}</span>
      </span>
    );
  }

  return (
    <motion.div
      initial={reducedMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={springs.snappy}
      className="flex flex-col items-center px-6 py-10 text-center"
    >
      <div className="flex size-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
        <Lock aria-hidden="true" className="size-6" />
      </div>
      <h3 className="mt-3 text-base font-semibold text-balance">{LOCKED_GROUP_TITLE}</h3>
      <p className="mt-1 max-w-72 text-sm leading-relaxed text-muted-foreground">
        As contas deste grupo são criptografadas. Elas aparecem aqui sozinhas assim que alguém do grupo abrir o Dividimos.
      </p>
    </motion.div>
  );
}
