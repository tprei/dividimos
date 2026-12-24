"use client";

import * as React from "react";
import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog";

import { Button } from "@/shared/ui/button";
import { useBackHandler } from "@/shared/device/use-back-handler";

export interface ConfirmationDialogProps {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmationDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: ConfirmationDialogProps): React.JSX.Element {
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  useBackHandler(open, onCancel);

  return (
    <AlertDialogPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <AlertDialogPrimitive.Portal>
        <AlertDialogPrimitive.Backdrop
          forceRender
          data-slot="confirmation-backdrop"
          onClick={onCancel}
          className="fixed inset-0 z-50 bg-confirm-scrim duration-200 data-open:animate-in data-open:fade-in-0 data-closed:duration-120 data-closed:animate-out data-closed:fade-out-0 motion-reduce:duration-0"
        />
        <AlertDialogPrimitive.Popup
          data-slot="confirmation-dialog"
          initialFocus={cancelRef}
          className="fixed left-1/2 top-[calc(var(--app-viewport-top)+var(--app-viewport-height)-0.75rem-var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)))] z-50 flex w-[calc(var(--app-viewport-width)-1.5rem)] max-w-sm -translate-x-1/2 -translate-y-full flex-col gap-4 rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-lg outline-none duration-200 ease-out data-open:animate-in data-open:fade-in-0 motion-safe:data-open:slide-in-from-bottom-4 data-closed:duration-120 data-closed:animate-out data-closed:fade-out-0 motion-safe:data-closed:slide-out-to-bottom-2 motion-reduce:duration-0 sm:top-[calc(var(--app-viewport-top)+var(--app-viewport-height)/2)] sm:-translate-y-1/2 motion-safe:sm:data-open:slide-in-from-bottom-0 motion-safe:sm:data-open:zoom-in-95 motion-safe:sm:data-closed:slide-out-to-bottom-0 motion-safe:sm:data-closed:zoom-out-95"
        >
          <div className="flex flex-col gap-1.5">
            <AlertDialogPrimitive.Title className="text-lg leading-snug font-bold break-words">
              {title}
            </AlertDialogPrimitive.Title>
            {description && (
              <AlertDialogPrimitive.Description className="text-sm leading-relaxed text-muted-foreground">
                {description}
              </AlertDialogPrimitive.Description>
            )}
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button ref={cancelRef} variant="outline" size="lg" className="sm:min-w-32" onClick={onCancel}>
              {cancelLabel}
            </Button>
            <Button variant="destructive" size="lg" className="sm:min-w-32" onClick={onConfirm}>
              {confirmLabel}
            </Button>
          </div>
        </AlertDialogPrimitive.Popup>
      </AlertDialogPrimitive.Portal>
    </AlertDialogPrimitive.Root>
  );
}
