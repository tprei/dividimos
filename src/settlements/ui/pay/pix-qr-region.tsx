import { motion } from "framer-motion";
import { formatBRL } from "@/shared/kernel/cents";
import { popIn } from "@/shared/ui/animations";
import { cn } from "@/shared/ui/cn";
import { PixStatusContent } from "./pix-status-content";
import type { PixQrCode } from "./use-pix-qr-code";
import { QrCode } from "@/shared/ui/qr-code";

interface PixQrRegionProps {
  showsQr: boolean;
  qr: PixQrCode;
  recipientName: string;
  qrAmountCents: number;
}

export function PixQrRegion({ showsQr, qr, recipientName, qrAmountCents }: PixQrRegionProps) {
  const { payload, copiaECola, retrying, generatePayload } = qr;
  return (
    <div
      id="pix-qr-region"
      className={cn(showsQr && "compact:w-[112px] compact:shrink-0")}
    >
      {showsQr ? (
        <motion.div
          variants={popIn} initial="hidden" animate="visible"
          className="mt-3 flex justify-center rounded-2xl border border-border bg-paper p-3 compact:p-2"
        >
          <QrCode
            value={copiaECola}
            label={`QR Pix de ${formatBRL(qrAmountCents)}`}
            className="w-60 compact:w-[104px]"
          />
        </motion.div>
      ) : !copiaECola ? (
        <motion.div
          variants={popIn} initial="hidden" animate="visible"
          className="mt-3 flex flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-muted/30 p-4 text-center"
        >
          <PixStatusContent
            payload={payload}
            recipientName={recipientName}
            retrying={retrying}
            onRetry={generatePayload}
          />
        </motion.div>
      ) : null}
    </div>
  );
}
