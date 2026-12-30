import Image from "next/image";
import type { PaymentMode } from "@/settlements/domain/payment-pair";
import tones from "@/settlements/ui/pix-side/pix-side.module.css";
import { cn } from "@/shared/ui/cn";
import { Miniature } from "@/shared/ui/miniature";
import styles from "./shared-image.module.css";

/** The same coin leaves the phone or lands in the piggy bank. */
export function PixSideArt({ mode, className }: { mode: PaymentMode; className?: string }) {
  const paid = mode === "pay";
  return (
    <span aria-hidden="true" className={cn(styles.art, styles[mode], tones[mode], className)}>
      <svg viewBox="0 0 100 70" className={styles.trail}>
        <path d={paid ? "M52 33 L63 24 M56 44 L70 33 M50 20 L58 14" : "M6 4 L17 9 M2 17 L15 20 M14 -8 L24 -2"} />
      </svg>
      <Miniature kind={paid ? "celular" : "cofrinho"} className={styles.piece} />
      <Image src="/images/celebrate/cara.webp" alt="" width={288} height={288} unoptimized className={styles.coin} />
    </span>
  );
}
