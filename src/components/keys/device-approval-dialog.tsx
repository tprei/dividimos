"use client";

import { useState } from "react";
import { Loader2, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { haptics } from "@/hooks/use-haptics";
import { ComparisonCode } from "./comparison-code";
import { timeAgo } from "./relative-time";

export interface DeviceApprovalDialogProps {
  open: boolean;
  deviceLabel: string;
  requestedAt: string;
  code: string | null;
  busy: boolean;
  onApprove: () => void;
  onDecline: () => void;
  onOpenChange: (open: boolean) => void;
  returnFocus?: HTMLElement | null;
}

type Choice = "approve" | "decline";

export function DeviceApprovalDialog({
  open,
  deviceLabel,
  requestedAt,
  code,
  busy,
  onApprove,
  onDecline,
  onOpenChange,
  returnFocus,
}: DeviceApprovalDialogProps): React.JSX.Element {
  const [choice, setChoice] = useState<Choice>("approve");
  const choose = (next: Choice) => {
    setChoice(next);
    haptics.tap();
    if (next === "approve") onApprove();
    else onDecline();
  };

  return (
    <Dialog open={open} dismissable={!busy} onOpenChange={(next) => onOpenChange(next)}>
      <DialogContent
        showCloseButton={false}
        aria-busy={busy}
        finalFocus={returnFocus ? () => returnFocus.isConnected ? returnFocus : null : undefined}
      >
        <DialogHeader>
          <div className="mb-2 flex size-11 items-center justify-center rounded-xl bg-primary/10 text-primary-text">
            <Smartphone aria-hidden="true" className="size-5" />
          </div>
          <DialogTitle>Novo aparelho quer acessar suas contas</DialogTitle>
          <DialogDescription className="leading-relaxed">
            Só aprove se foi você entrando agora. Se não foi, toque em Recusar.
          </DialogDescription>
        </DialogHeader>

        <p className="flex min-w-0 items-baseline text-sm">
          <span className="truncate font-semibold" title={deviceLabel}>{deviceLabel}</span>
          <span className="shrink-0 text-muted-foreground">
            ,{" "}
            <time dateTime={requestedAt}>{timeAgo(requestedAt)}</time>
          </span>
        </p>

        <div className="rounded-xl border bg-background px-4 py-4 text-center">
          <p className="text-xs font-semibold text-muted-foreground">Tem que ser igual ao do novo aparelho</p>
          <div className="mt-1.5 grid min-h-11 place-items-center">
            {code === null ? (
              <p role="status" className="text-sm text-muted-foreground">Esperando o código do novo aparelho…</p>
            ) : (
              <ComparisonCode code={code} size="lg" />
            )}
          </div>
        </div>

        <DialogFooter>
          <Button type="button" size="lg" variant="outline" disabled={busy} aria-busy={busy && choice === "decline"} onClick={() => choose("decline")}>
            {busy && choice === "decline" && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
            {busy && choice === "decline" ? "Recusando…" : "Recusar"}
          </Button>
          <Button type="button" size="lg" disabled={busy || code === null} aria-busy={busy && choice === "approve"} onClick={() => choose("approve")}>
            {busy && choice === "approve" && <Loader2 aria-hidden="true" className="motion-safe:animate-spin" />}
            {busy && choice === "approve" ? "Aprovando…" : "Aprovar"}
          </Button>
        </DialogFooter>
        {busy && <p role="status" className="sr-only">{choice === "approve" ? "Aprovando o novo aparelho…" : "Recusando o novo aparelho…"}</p>}
      </DialogContent>
    </Dialog>
  );
}
