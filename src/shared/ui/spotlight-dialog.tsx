"use client";

import type { ReactNode, RefObject } from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { useBackHandler } from "@/shared/device/use-back-handler";

export function SpotlightDialog({
  open,
  onDismiss,
  labelId,
  descriptionId,
  initialFocus,
  mask,
  children,
}: {
  open: boolean;
  onDismiss: () => void;
  labelId: string;
  descriptionId?: string;
  initialFocus?: RefObject<HTMLElement | null>;
  mask: ReactNode;
  children: ReactNode;
}) {
  useBackHandler(open, onDismiss);

  if (!open) return null;

  return (
    <DialogPrimitive.Root
      open={open}
      disablePointerDismissal
      onOpenChange={(next) => {
        if (!next) onDismiss();
      }}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Popup
          data-slot="spotlight-content"
          aria-labelledby={labelId}
          aria-describedby={descriptionId}
          initialFocus={initialFocus}
          className="fixed inset-0 z-spotlight outline-none"
        >
          {mask}
          {children}
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
