"use client";

import { cn } from "@/shared/ui/cn";
import { Miniature } from "@/shared/ui/miniature";
import { ShareHeader } from "./share-header";
import { SharedImageCard, type SharedImageCardProps } from "./shared-image-card";
import styles from "./shared-image.module.css";

const PRESSABLE =
  "focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-ring motion-safe:transition-transform motion-safe:active:scale-[0.97]";

/** White paper with a thin outline that follows the tear. */
function PaperEdge() {
  return (
    <>
      <span aria-hidden="true" className={cn("absolute inset-0 rounded-t-2xl bg-border", styles.tornBottom)} />
      <span aria-hidden="true" className={cn("absolute inset-x-px top-px bottom-0.5 rounded-t-2xl bg-card", styles.tornBottom)} />
    </>
  );
}

function BillPaper({ onPick }: { onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      className={cn("relative flex min-h-28 w-full items-center gap-2 rounded-t-2xl pr-4 pb-2 pl-3 text-left", PRESSABLE)}
    >
      <PaperEdge />
      <Miniature kind="notinha" className="relative -my-3 shrink-0 [--size:7.25rem]" />
      <span className="relative min-w-0 flex-1">
        <span className="block text-lg leading-6 font-bold">Uma conta</span>
        <span className="block text-sm leading-5 text-muted-foreground">Pra dividir com a galera</span>
      </span>
    </button>
  );
}

export interface ShareQuestionProps extends SharedImageCardProps {
  onBill: () => void;
  onClose: () => void;
}

/** The image and what it can be. */
export function ShareQuestion({ onBill, onClose, ...image }: ShareQuestionProps) {
  return (
    <>
      <ShareHeader title="O que você mandou?" onClose={onClose} />
      <div className="space-y-5 px-4 pt-1 pb-[max(1.5rem,env(safe-area-inset-bottom))] compact:space-y-3">
        <SharedImageCard {...image} />
        <BillPaper onPick={onBill} />
      </div>
    </>
  );
}
