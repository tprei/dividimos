import type { ReactNode } from "react";
import { QrCode } from "@/shared/ui/qr-code";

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
      <div className="flex aspect-square w-52 max-w-full shrink-0 items-center justify-center compact:w-32">
        <QrCode value={value} label={label} className="w-full" />
      </div>
      <div className="mt-1 flex max-w-full min-w-0 flex-wrap items-center justify-center gap-x-2.5 gap-y-1 compact:mt-0 compact:flex-1 compact:flex-col compact:flex-nowrap compact:items-start compact:gap-1.5">
        {face}
        <div className="max-w-full min-w-0">
          <p className="line-clamp-2 text-base leading-5 font-bold wrap-anywhere" title={title}>{title}</p>
          <p className="text-sm leading-5 text-obj-ink-soft">{detail}</p>
        </div>
      </div>
    </div>
  );
}
