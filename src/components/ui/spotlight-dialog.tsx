"use client";

import type { ReactNode } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { useBackHandler } from "@/hooks/use-back-handler";

export function SpotlightDialog({
  open,
  onDismiss,
  labelId,
  descriptionId,
  mask,
  children,
  celebration = false,
}: {
  open: boolean;
  onDismiss: () => void;
  labelId: string;
  descriptionId?: string;
  mask: ReactNode;
  children: ReactNode;
  celebration?: boolean;
}) {
  useBackHandler(open && !celebration, onDismiss);

  if (!open) return null;

  return (
    <DialogPrimitive.Root
      open={open}
      disablePointerDismissal
      onOpenChange={(next) => {
        if (!next && !celebration) onDismiss();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop
          data-slot="spotlight-backdrop"
          className="fixed inset-0 z-spotlight"
        >
          {mask}
        </DialogPrimitive.Backdrop>
        <DialogPrimitive.Popup
          data-slot="spotlight-content"
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          className="fixed inset-0 z-spotlight outline-none"
        >
          {children}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
