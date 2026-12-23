"use client";

import { motion } from "framer-motion";
import { FileText } from "lucide-react";
import { Money } from "@/components/shared/money";
import { Button } from "@/components/ui/button";
import { fadeUp } from "@/lib/animations";

export interface DraftResumeBannerProps {
  /** Already the display title: pass null when the draft never got a name. */
  title: string | null;
  itemCount: number;
  totalCents: number;
  onContinue: () => void;
  onDiscardRequest?: () => void;
}

export function DraftResumeBanner({
  title,
  itemCount,
  totalCents,
  onContinue,
  onDiscardRequest,
}: DraftResumeBannerProps) {
  const draftName =
    title ?? (itemCount > 0 ? `${itemCount} ${itemCount === 1 ? "item" : "itens"}` : "Conta sem título");

  return (
    <motion.div
      role="status"
      aria-label={`Rascunho ${draftName}`}
      variants={fadeUp()}
      initial="hidden"
      animate="visible"
      className="flex min-h-12 items-center gap-2 rounded-panel border border-border bg-card px-2.5 py-1.5"
    >
      <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-sm leading-5 font-semibold wrap-anywhere" title={draftName}>{draftName}</p>
        {totalCents > 0 && <Money cents={totalCents} className="text-xs text-muted-foreground" />}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button variant="secondary" size="sm" onClick={onContinue}>
          Continuar
        </Button>
        {onDiscardRequest ? (
          <Button variant="ghost" size="sm" onClick={onDiscardRequest}>
            Descartar
          </Button>
        ) : null}
      </div>
    </motion.div>
  );
}
