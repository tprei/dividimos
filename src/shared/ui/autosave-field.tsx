"use client";

import { Check } from "lucide-react";
import type { FocusEvent, ReactNode } from "react";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import type { SaveState } from "@/shared/ui/use-autosave";

export interface AutosaveFieldProps {
  label: string;
  htmlFor?: string;
  state: SaveState;
  problem?: string;
  hint?: string;
  messageId?: string;
  onRetry: () => void;
  className?: string;
  children: ReactNode;
}

export function whenFocusLeaves(finish: () => void) {
  return (event: FocusEvent<HTMLElement>) => {
    if (document.activeElement !== event.currentTarget) finish();
  };
}

export function AutosaveField({
  label,
  htmlFor,
  state,
  problem,
  hint,
  messageId,
  onRetry,
  className,
  children,
}: AutosaveFieldProps) {
  const heading = "min-w-0 text-sm leading-5 font-medium";
  const message = problem ?? (state.status === "failed" ? state.message : undefined);
  return (
    <div className={cn("grid gap-1", className)}>
      <div className="flex min-h-5 items-center justify-between gap-3">
        {htmlFor === undefined ? (
          <p className={heading}>{label}</p>
        ) : (
          <label htmlFor={htmlFor} className={heading}>
            {label}
          </label>
        )}
        <span role="status" className="flex shrink-0 items-center gap-1 text-xs leading-5 font-medium">
          {state.status === "saving" && <span className="text-muted-foreground">Salvando…</span>}
          {state.status === "saved" && (
            <span className="flex items-center gap-1 text-success-text motion-safe:animate-in motion-safe:fade-in-0">
              <Check aria-hidden="true" className="size-3.5" />
              Salvo
            </span>
          )}
        </span>
      </div>
      {children}
      {message !== undefined && (
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <p id={messageId} role="alert" className="min-w-0 flex-1 basis-40 text-sm leading-5 text-destructive-text">
            {message}
          </p>
          {problem === undefined && (
            <Button variant="ghost" className="-mr-2 px-2" onClick={onRetry}>
              Tentar de novo
            </Button>
          )}
        </div>
      )}
      {message === undefined && hint !== undefined && (
        <p id={messageId} role="status" className="text-sm leading-5 text-muted-foreground wrap-anywhere">
          {hint}
        </p>
      )}
    </div>
  );
}
