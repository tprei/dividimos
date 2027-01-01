"use client";

import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog";
import { useRef, type JSX, type ReactNode } from "react";
import { useBackHandler } from "@/shared/device/use-back-handler";
import { Button } from "@/shared/ui/button";

export interface ConfirmationDialogProps {
  open: boolean;
  /** The question, naming what it is about. */
  title: ReactNode;
  /** What happens, in one sentence. */
  description?: ReactNode;
  /** The verb on the button. */
  confirmLabel: string;
  /** Locks the answer until something in the dialog is done. The description says what. */
  confirmDisabled?: boolean;
  cancelLabel?: string;
  /** `default` for an answer that takes nothing away. */
  tone?: "danger" | "default";
  /** Keeps the dialog open and closed to everything else while the action runs. */
  pending?: boolean;
  pendingLabel?: string;
  error?: string | null;
  /** A choice that goes with the answer, above the buttons. */
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmationDialog({
  open,
  title,
  description,
  confirmLabel,
  confirmDisabled = false,
  cancelLabel = "Cancelar",
  tone = "danger",
  pending = false,
  pendingLabel,
  error = null,
  children,
  onConfirm,
  onCancel,
}: ConfirmationDialogProps): JSX.Element {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const cancel = () => {
    if (!pending) onCancel();
  };
  useBackHandler(open, cancel);

  return (
    <AlertDialogPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) cancel();
      }}
    >
      <AlertDialogPrimitive.Portal>
        <AlertDialogPrimitive.Backdrop
          forceRender
          data-slot="confirmation-backdrop"
          onClick={cancel}
          className="fixed inset-0 z-50 bg-confirm-scrim duration-200 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:duration-120 data-closed:animate-out data-closed:fade-out-0 motion-reduce:duration-0"
        />
        <AlertDialogPrimitive.Popup
          data-slot="confirmation-dialog"
          // The library's own focus scrolls a tall dialog down to the button.
          initialFocus={() => {
            cancelRef.current?.focus({ preventScroll: true });
            return false;
          }}
          inert={!open}
          aria-busy={pending || undefined}
          className="fixed top-[calc(var(--app-viewport-top)+var(--app-viewport-height)/2)] left-1/2 z-50 flex max-h-[calc(var(--app-viewport-height)-var(--safe-area-inset-top,env(safe-area-inset-top,0px))-var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px))-1.5rem)] w-[calc(var(--app-viewport-width)-2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card p-5 text-card-foreground shadow-lg outline-none duration-200 ease-out data-open:animate-in data-open:fade-in-0 motion-safe:data-open:zoom-in-95 data-closed:duration-120 data-closed:animate-out data-closed:fade-out-0 motion-safe:data-closed:zoom-out-95 motion-reduce:duration-0"
        >
          <div className="space-y-1.5">
            <AlertDialogPrimitive.Title className="text-lg leading-snug font-bold text-pretty wrap-anywhere">
              {title}
            </AlertDialogPrimitive.Title>
            {description && (
              <AlertDialogPrimitive.Description
                render={<div />}
                className="text-sm leading-relaxed text-pretty text-muted-foreground wrap-anywhere"
              >
                {description}
              </AlertDialogPrimitive.Description>
            )}
          </div>
          {children}
          {error && (
            <p role="alert" className="text-sm text-destructive-text">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              ref={cancelRef}
              variant="outline"
              className="h-auto min-h-11 flex-1 basis-32 py-2 text-base whitespace-normal"
              disabled={pending}
              onClick={cancel}
            >
              {cancelLabel}
            </Button>
            <Button
              variant={tone === "danger" ? "destructive" : "default"}
              className="h-auto min-h-11 flex-1 basis-32 py-2 text-base whitespace-normal"
              focusableWhenDisabled={!confirmDisabled}
              disabled={confirmDisabled}
              pending={pending}
              pendingLabel={pendingLabel}
              onClick={onConfirm}
            >
              {confirmLabel}
            </Button>
          </div>
        </AlertDialogPrimitive.Popup>
      </AlertDialogPrimitive.Portal>
    </AlertDialogPrimitive.Root>
  );
}
