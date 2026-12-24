"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ConfirmationDialog } from "@/shared/ui/confirmation-dialog";
import { haptics } from "@/shared/device/haptics";

export interface ConfirmationRequest {
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel: string;
}

export function discardChoice(title: string): ConfirmationRequest {
  return { title, confirmLabel: "Descartar", cancelLabel: "Continuar editando" };
}

export const SIGN_OUT_CHOICE: ConfirmationRequest = {
  title: "Sair da conta?",
  confirmLabel: "Sair",
  cancelLabel: "Cancelar",
};

/**
 * In-app `window.confirm`. Render `confirmation` inside the same `<Dialog>` or
 * `<Sheet>` whose close it guards, so it nests above it. A second request while
 * one is open resolves false; the open choice keeps the decision.
 */
export function useConfirmation(): {
  confirm: (request: ConfirmationRequest) => Promise<boolean>;
  confirmation: React.JSX.Element | null;
} {
  const [request, setRequest] = useState<ConfirmationRequest | null>(null);
  const [open, setOpen] = useState(false);
  const pending = useRef<((choice: boolean) => void) | null>(null);

  const settle = useCallback((choice: boolean) => {
    const resolve = pending.current;
    if (!resolve) return;
    pending.current = null;
    setOpen(false);
    if (choice) haptics.impact();
    resolve(choice);
  }, []);

  const confirm = useCallback((next: ConfirmationRequest) => {
    if (pending.current) return Promise.resolve(false);
    setRequest(next);
    setOpen(true);
    return new Promise<boolean>((resolve) => {
      pending.current = resolve;
    });
  }, []);

  useEffect(() => () => settle(false), [settle]);

  const confirmation = request && (
    <ConfirmationDialog
      open={open}
      {...request}
      onConfirm={() => settle(true)}
      onCancel={() => settle(false)}
    />
  );

  return { confirm, confirmation };
}
