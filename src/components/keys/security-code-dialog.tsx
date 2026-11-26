"use client";

import { ShieldAlert, ShieldCheck } from "lucide-react";
import { useRef } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { ComparisonCode } from "./comparison-code";

export interface SecurityCodeDialogProps {
  open: boolean;
  name: string;
  code: string;
  changed: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SecurityCodeDialog({ open, name, code, changed, onOpenChange }: SecurityCodeDialogProps): React.JSX.Element {
  const Icon = changed ? ShieldAlert : ShieldCheck;
  const titleRef = useRef<HTMLHeadingElement>(null);
  return (
    <Dialog open={open} onOpenChange={(next) => onOpenChange(next)}>
      <DialogContent showCloseButton={false} initialFocus={titleRef} className="overflow-hidden compact:gap-2">
        <div className="min-h-0 space-y-3 overflow-y-auto overscroll-contain compact:space-y-2">
          <DialogHeader>
            <div
              className={cn(
                "mb-2 flex size-11 items-center justify-center rounded-xl compact:hidden",
                changed ? "bg-warning/10 text-warning-text" : "bg-success/10 text-success-text",
              )}
            >
              <Icon aria-hidden="true" className="size-5" />
            </div>
            <DialogTitle ref={titleRef} tabIndex={-1} className="outline-none">Código de segurança</DialogTitle>
            <DialogDescription className="break-words">Você e {name}</DialogDescription>
          </DialogHeader>

          {changed && (
            <p className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2.5 text-sm leading-relaxed text-warning-text compact:py-2">
              <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 break-words">
                Esse código mudou. Isso pode acontecer ao trocar de celular ou começar sem backup.
              </span>
            </p>
          )}

          <div className="rounded-xl border bg-background px-3 py-5 compact:py-3">
            <ComparisonCode code={code} size="md" />
          </div>

          <p className="text-sm leading-relaxed break-words text-muted-foreground">
            Comparem os códigos pessoalmente. Se forem iguais, ninguém no meio do caminho consegue ler as contas que vocês
            compartilham nem se passar por um de vocês.
          </p>
        </div>
        <DialogFooter showCloseButton className="shrink-0" />
      </DialogContent>
    </Dialog>
  );
}
