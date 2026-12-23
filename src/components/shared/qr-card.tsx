import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { QrCanvas } from "@/components/shared/qr-canvas";

/** Drawn at three times its size, so it stays crisp on phone screens. */
const QR_OPTIONS = { width: 624, margin: 2 };

export interface QrCardProps {
  /** Null while the code is still being prepared. */
  value: string | null;
  /** What the code is, for someone who cannot see it. */
  label: string;
  /** Whose code it is, as an avatar. */
  face: ReactNode;
  title: string;
  detail: ReactNode;
}

/** A code for another phone to scan, always on paper white, with the face and name of whoever it leads to. */
export function QrCard({ value, label, face, title, detail }: QrCardProps) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-border bg-paper px-4 pt-3 pb-4 text-obj-ink compact:flex-row compact:gap-3 compact:p-2">
      {value === null ? (
        <div role="status" aria-label="Preparando o QR code" className="flex size-52 shrink-0 items-center justify-center compact:size-32">
          <Loader2 aria-hidden="true" className="size-7 text-obj-ink-soft motion-safe:animate-spin" />
        </div>
      ) : (
        <div className="flex size-52 shrink-0 items-center justify-center compact:size-32">
          <QrCanvas value={value} label={label} options={QR_OPTIONS} className="size-full" />
        </div>
      )}
      <div className="mt-1 flex max-w-full min-w-0 items-center gap-2.5 compact:mt-0 compact:flex-1 compact:flex-col compact:items-start compact:gap-1.5">
        {face}
        <div className="max-w-full min-w-0">
          <p className="truncate text-base leading-5 font-bold compact:line-clamp-2 compact:whitespace-normal" title={title}>{title}</p>
          <p className="truncate text-sm leading-5 text-obj-ink-soft">{detail}</p>
        </div>
      </div>
    </div>
  );
}
