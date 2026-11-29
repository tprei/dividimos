"use client";

import { ShieldAlert, ShieldCheck } from "lucide-react";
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
  return (
    <Dialog open={open} onOpenChange={(next) => onOpenChange(next)}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <div
            className={cn(
              "mb-2 flex size-11 items-center justify-center rounded-xl",
              changed ? "bg-warning/10 text-warning-text" : "bg-success/10 text-success-text",
            )}
          >
            <Icon aria-hidden="true" className="size-5" />
          </div>
          <DialogTitle>Código de segurança</DialogTitle>
          <DialogDescription className="break-words">Você e {name}</DialogDescription>
        </DialogHeader>

        {changed && (
          <p className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2.5 text-sm leading-relaxed text-warning-text">
            <ShieldAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 break-words">
              Esse código mudou. É normal se {name} trocou de celular; na dúvida, confiram pessoalmente.
            </span>
          </p>
        )}

        <div className="rounded-xl border bg-background px-3 py-5">
          <ComparisonCode code={code} size="md" />
        </div>

        <p className="text-sm leading-relaxed break-words text-muted-foreground">
          Quando estiverem juntos, comparem com o código no celular de {name}. Se for igual, ninguém no meio do caminho
          consegue se passar por vocês.
        </p>

        <DialogFooter showCloseButton />
      </DialogContent>
    </Dialog>
  );
}
