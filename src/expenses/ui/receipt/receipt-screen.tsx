"use client";

import type { ReactNode } from "react";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { cn } from "@/shared/ui/cn";
import { ScreenHeader } from "@/shared/ui/screen-header";

export interface ReceiptScreenProps {
  subtitle?: string;
  onBack: () => void;
  children: ReactNode;
}

export function ReceiptScreen({ subtitle, onBack, children }: ReceiptScreenProps) {
  useBackHandler(true, onBack);
  return (
    <>
      <ScreenHeader back onBack={onBack} title="Recibo" subtitle={subtitle} />
      <div className="px-4 pt-3">{children}</div>
    </>
  );
}

export function ReceiptStep({
  children,
  className,
  ...status
}: {
  children: ReactNode;
  className?: string;
  role?: "status";
  "aria-label"?: string;
}) {
  return (
    <div
      {...status}
      className={cn(
        "mx-auto flex min-h-[calc(var(--app-viewport-height)-8rem)] w-full max-w-sm flex-col justify-center gap-6 compact:gap-4",
        className,
      )}
    >
      {children}
    </div>
  );
}
