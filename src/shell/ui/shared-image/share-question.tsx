"use client";

import { motion } from "framer-motion";
import type { PaymentMode } from "@/settlements/domain/payment-pair";
import { PIX_SIDE_COPY } from "@/settlements/ui/pix-side/pix-side-copy";
import tones from "@/settlements/ui/pix-side/pix-side.module.css";
import { cn } from "@/shared/ui/cn";
import { Miniature } from "@/shared/ui/miniature";
import { SectionCard } from "@/shared/ui/section-card";
import { PixSideArt } from "./pix-side-art";
import { ShareHeader } from "./share-header";
import { SharedImageCard, type SharedImageCardProps } from "./shared-image-card";
import styles from "./shared-image.module.css";

const PRESSABLE =
  "focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-ring motion-safe:transition-transform motion-safe:active:scale-[0.97]";

function OrLine() {
  return (
    <div className="flex items-center gap-3 text-sm font-semibold text-muted-foreground">
      <span className="h-px flex-1 bg-border" />
      ou
      <span className="h-px flex-1 bg-border" />
    </div>
  );
}

/** White paper with a thin outline that follows the tear. */
function PaperEdge() {
  return (
    <>
      <span aria-hidden="true" className={cn("absolute inset-0 rounded-t-2xl bg-border", styles.tornBottom)} />
      <span
        aria-hidden="true"
        className={cn("absolute inset-x-px top-px bottom-0.5 rounded-t-2xl bg-card", styles.tornBottom)}
      />
    </>
  );
}

function BillPaper({ onPick }: { onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      className={cn(
        "relative flex min-h-28 w-full items-center gap-2 rounded-t-2xl pr-4 pb-2 pl-3 text-left",
        PRESSABLE,
      )}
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

function PixHalf({ mode, onPick }: { mode: PaymentMode; onPick: (mode: PaymentMode) => void }) {
  const paid = mode === "pay";
  const { title, link } = PIX_SIDE_COPY[mode];
  return (
    <button
      type="button"
      data-pix={mode}
      onClick={() => onPick(mode)}
      className={cn(
        "relative flex min-h-46 flex-col justify-end px-4 pb-4",
        paid ? "items-end text-right" : "items-start text-left",
        tones[mode],
        PRESSABLE,
      )}
    >
      {paid ? (
        <>
          <span aria-hidden="true" className={cn("absolute inset-y-0 right-0 -left-2 bg-card", styles.tornLeft)} />
          <span aria-hidden="true" className={cn("absolute inset-y-0 right-0 -left-1", tones.tint, styles.tornLeft)} />
        </>
      ) : (
        <span aria-hidden="true" className={cn("absolute inset-y-0 -right-2 left-0", tones.tint)} />
      )}
      <motion.span layoutId={`pix-art-${mode}`} className="relative mb-3 self-center">
        <PixSideArt mode={mode} />
      </motion.span>
      <span className="relative text-lg leading-6 font-bold">{title}</span>
      <span className="relative text-base leading-6">{link}…</span>
    </button>
  );
}

export interface ShareQuestionProps extends SharedImageCardProps {
  onBill: () => void;
  onPix: (mode: PaymentMode) => void;
  onClose: () => void;
}

/** One question with three answers. The comprovante is a single card torn in two, with a light tone on each half. */
export function ShareQuestion({ onBill, onPix, onClose, ...image }: ShareQuestionProps) {
  return (
    <>
      <ShareHeader title="O que você mandou?" onClose={onClose} />
      <div className="space-y-5 px-4 pt-1 pb-[max(1.5rem,env(safe-area-inset-bottom))] compact:space-y-3">
        <SharedImageCard {...image} />
        <BillPaper onPick={onBill} />
        <OrLine />
        <SectionCard>
          <h2 className="border-b border-dashed border-border px-4 py-3 text-center text-base leading-6 font-bold">
            Um comprovante de transferência
          </h2>
          <div className="grid grid-cols-2">
            <PixHalf mode="collect" onPick={onPix} />
            <PixHalf mode="pay" onPick={onPix} />
          </div>
        </SectionCard>
      </div>
    </>
  );
}
