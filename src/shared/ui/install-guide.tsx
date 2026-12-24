"use client";

import { Ellipsis, EllipsisVertical, MonitorDown, Share, SquarePlus, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { InstallBrowser } from "@/shared/device/install";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Logo } from "@/shared/ui/logo";

export interface InstallGuideProps {
  browser: InstallBrowser;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface Step {
  id: string;
  text: ReactNode;
  symbol: LucideIcon;
}

const SHARE: Step = { id: "share", text: <>Toque em <b>Compartilhar</b></>, symbol: Share };
const ADD: Step = { id: "add", text: <>Toque em <b>Adicionar à Tela de Início</b></>, symbol: SquarePlus };

const STEPS: Record<InstallBrowser, readonly Step[]> = {
  "safari-with-menu": [{ id: "more", text: "Toque nos três pontos do Safari", symbol: Ellipsis }, SHARE, ADD],
  safari: [SHARE, ADD],
  android: [
    { id: "menu", text: "Abra o menu do navegador", symbol: EllipsisVertical },
    { id: "install", text: <>Toque em <b>Instalar aplicativo</b> ou <b>Adicionar à tela inicial</b></>, symbol: MonitorDown },
  ],
};

export function InstallGuide({ browser, open, onOpenChange }: InstallGuideProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Pôr na tela de início</DialogTitle>
        </DialogHeader>
        <div className="flex items-center gap-3 rounded-panel bg-muted p-3">
          <span aria-hidden="true" className="shrink-0"><Logo size="lg" showText={false} /></span>
          <p className="min-w-0 text-sm leading-5">
            {browser === "android" ? "Abre direto, em tela cheia." : "Abre direto, em tela cheia, e avisa quando te pagarem."}
          </p>
        </div>
        <ol className="divide-y divide-border">
          {STEPS[browser].map(({ id, text, symbol: Symbol }, index) => (
            <li key={id} className="flex min-h-16 items-center gap-3 py-2">
              <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-sm font-bold text-primary-text tabular-nums">
                {index + 1}
              </span>
              <span className="min-w-0 flex-1 text-base leading-5 [&_b]:font-semibold">{text}</span>
              <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-panel bg-muted text-foreground">
                <Symbol className="size-6" />
              </span>
            </li>
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  );
}
