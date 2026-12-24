"use client";

import { useEffect, useRef } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { Button } from "@/shared/ui/button";
import type { ExpenseDetail } from "@/ledger/domain/expense-record";
import { cn } from "@/shared/ui/cn";

export interface ExpenseConflictPanelProps {
  status: "loading" | "ready" | "error";
  detail: ExpenseDetail | null;
  onRetry: () => void;
  onAccept: () => void;
  className?: string;
}

export function ExpenseConflictPanel({
  status,
  detail,
  onRetry,
  onAccept,
  className,
}: ExpenseConflictPanelProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  const authorName = detail?.participants.find(
    (p) => p.user?.id === detail.current.authorId,
  )?.user?.name;

  const heading =
    status === "ready" && detail && authorName
      ? `${authorName} alterou esta conta enquanto você editava`
      : "Esta conta mudou enquanto você editava";

  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="alert"
      className={cn(
        "rounded-panel border border-warning/30 bg-warning/10 px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        className,
      )}
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-text" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-0.5 text-sm wrap-break-word">
          <p className="font-semibold">{heading}</p>
          {status === "error" ? (
            <p className="text-destructive-text">Não deu pra carregar a versão mais recente.</p>
          ) : (
            <p>Se carregar a versão nova, suas alterações são substituídas.</p>
          )}
        </div>
      </div>
      <div className="mt-1.5 flex justify-end">
        <Button
          type="button"
          size="sm"
          variant="outline"
          pending={status === "loading"}
          pendingLabel="Carregando…"
          onClick={status === "error" ? onRetry : onAccept}
        >
          {status === "error" ? (
            <>
              <RefreshCw className="size-4" aria-hidden="true" />
              Tentar de novo
            </>
          ) : (
            "Carregar versão mais recente"
          )}
        </Button>
      </div>
    </div>
  );
}
