"use client";

import { motion } from "framer-motion";
import { FileText } from "lucide-react";
import { Money } from "@/shared/ui/money";
import { Button } from "@/shared/ui/button";
import { fadeUp } from "@/shared/ui/animations";
import { itemCountText, UNTITLED_BILL } from "@/expenses/domain/draft-content";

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
  const draftName = title ?? (itemCount > 0 ? itemCountText(itemCount) : UNTITLED_BILL);

  return (
    <motion.div
      role="status"
      aria-label={`Rascunho ${draftName}`}
      variants={fadeUp()}
      initial="hidden"
      animate="visible"
      className="flex min-h-12 flex-wrap items-center gap-x-2 gap-y-1 rounded-panel border border-border bg-card px-2.5 py-1.5"
    >
      <div className="flex min-w-0 flex-1 basis-36 items-center gap-2">
        <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-sm leading-5 font-semibold wrap-break-word" title={draftName}>
            {draftName}
          </p>
          {totalCents > 0 && <Money cents={totalCents} className="text-xs text-muted-foreground" />}
        </div>
      </div>
      <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-1">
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
