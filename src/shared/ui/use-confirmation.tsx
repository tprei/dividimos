"use client";

import { useCallback, useEffect, useRef, useState, type JSX } from "react";
import { haptics } from "@/shared/device/haptics";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { ConfirmationDialog, type ConfirmationDialogProps } from "@/shared/ui/confirmation-dialog";

export interface ConfirmationRequest extends Pick<
  ConfirmationDialogProps,
  "title" | "description" | "confirmLabel" | "cancelLabel" | "tone" | "children"
> {
  /** Runs with the question still open, showing `pendingLabel`. A failure is read out there, and the person can answer again. */
  run?: () => Promise<void>;
  pendingLabel?: string;
}

export function discardChoice(title: string): ConfirmationRequest {
  return { title, confirmLabel: "Descartar", cancelLabel: "Continuar editando" };
}

export const SIGN_OUT_CHOICE: ConfirmationRequest = { title: "Sair da conta?", confirmLabel: "Sair" };

/**
 * In-app `window.confirm`. Render `confirmation` inside the same `<Dialog>` or
 * `<Sheet>` whose close it guards, so it nests above it. A second request while
 * one is open resolves false; the open choice keeps the decision.
 */
export function useConfirmation(): {
  confirm: (request: ConfirmationRequest) => Promise<boolean>;
  confirmation: JSX.Element | null;
} {
  const [request, setRequest] = useState<ConfirmationRequest | null>(null);
  const [open, setOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const answer = useRef<((choice: boolean) => void) | null>(null);

  const settle = useCallback((choice: boolean) => {
    const resolve = answer.current;
    if (!resolve) return;
    answer.current = null;
    setOpen(false);
    resolve(choice);
  }, []);

  const confirm = useCallback((next: ConfirmationRequest) => {
    if (answer.current) return Promise.resolve(false);
    setRequest(next);
    setError(null);
    setOpen(true);
    return new Promise<boolean>((resolve) => {
      answer.current = resolve;
    });
  }, []);

  useEffect(() => () => settle(false), [settle]);

  async function accept(run: ConfirmationRequest["run"]) {
    haptics.impact();
    if (!run) {
      settle(true);
      return;
    }
    setRunning(true);
    setError(null);
    try {
      await run();
      settle(true);
    } catch (cause) {
      haptics.error();
      setError(requestErrorMessage(cause));
    } finally {
      setRunning(false);
    }
  }

  let confirmation: JSX.Element | null = null;
  if (request) {
    const { run, ...question } = request;
    confirmation = (
      <ConfirmationDialog
        open={open}
        {...question}
        pending={running}
        error={error}
        onConfirm={() => void accept(run)}
        onCancel={() => settle(false)}
      />
    );
  }

  return { confirm, confirmation };
}
