"use client";

import type { ReactNode } from "react";
import { useWakeLock } from "@/shared/device/use-wake-lock";
import { QrCode, QrCodeBlank } from "@/shared/ui/qr-code";

export interface QrCardProps {
  /** Null while the code is still being prepared. */
  value: string | null;
  /** What the code is, for someone who cannot see it. */
  label: string;
  /** Whose code it is, as an avatar. */
  face: ReactNode;
  title: string;
  detail: ReactNode;
  blank?: ReactNode;
  /** Another way to the same place, for whoever does not scan. */
  alternative?: ReactNode;
}

/** A code for another phone to scan, always on paper white, with the face and name of whoever it leads to. */
export function QrCard({ value, label, face, title, detail, blank, alternative }: QrCardProps) {
  useWakeLock(value !== null && blank === undefined);
  return (
    <div className="@container w-full">
      <div className="light-object rounded-2xl border border-border bg-paper px-4 pt-3 pb-4 text-obj-ink compact:@sm:p-2">
        <div className="flex flex-col items-center compact:@sm:flex-row compact:@sm:gap-3">
          <div className="flex aspect-square w-52 max-w-full shrink-0 items-center justify-center">
            {blank === undefined ? (
              <QrCode value={value} label={label} className="w-full" />
            ) : (
              <QrCodeBlank>{blank}</QrCodeBlank>
            )}
          </div>
          <div className="mt-1 flex max-w-full min-w-0 flex-wrap items-center justify-center gap-x-2.5 gap-y-1 compact:@sm:mt-0 compact:@sm:flex-1 compact:@sm:justify-start">
            {face}
            <div className="max-w-full min-w-0">
              <p className="line-clamp-2 text-base leading-5 font-bold wrap-anywhere" title={title}>
                {title}
              </p>
              <p className="text-sm leading-5 text-obj-ink-soft">{detail}</p>
            </div>
          </div>
        </div>
        {alternative && <div className="mt-3 border-t border-border pt-3">{alternative}</div>}
      </div>
    </div>
  );
}
