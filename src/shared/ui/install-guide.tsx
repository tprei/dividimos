"use client";

import {
  Ellipsis,
  EllipsisVertical,
  ExternalLink,
  MonitorDown,
  Share,
  SquarePlus,
  ToggleRight,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import type { GuideBrowser } from "@/shared/device/install";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Logo } from "@/shared/ui/logo";

export interface InstallGuideProps {
  browser: GuideBrowser;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface Step {
  id: string;
  text: ReactNode;
  detail?: ReactNode;
  symbol?: LucideIcon;
}

interface Guide {
  title: string;
  steps: readonly Step[];
}

const OPEN_HERE_AGAIN: Step = {
  id: "install",
  text: (
    <>
      Por lá, toque em <b>Instalar</b>
    </>
  ),
};

const GUIDES: Record<GuideBrowser, Guide> = {
  ios: {
    title: "Instalar no iPad",
    steps: [
      {
        id: "share",
        text: (
          <>
            Toque em <b>Compartilhar</b>
          </>
        ),
        detail: (
          <>
            Se não aparecer, toque antes em <Ellipsis aria-hidden="true" className="inline size-5 text-foreground" />
            <span className="sr-only">três pontos</span>
          </>
        ),
        symbol: Share,
      },
      {
        id: "add-to-home",
        text: (
          <>
            Escolha <b>Adicionar à Tela de Início</b>
          </>
        ),
        detail: "Fica mais abaixo na lista",
        symbol: SquarePlus,
      },
      {
        id: "web-app",
        text: (
          <>
            Ative <b>Abrir como App da Web</b>
          </>
        ),
        detail: "Só se aparecer desativado",
        symbol: ToggleRight,
      },
      {
        id: "add",
        text: (
          <>
            Toque em <b>Adicionar</b>
          </>
        ),
      },
    ],
  },
  android: {
    title: "Instalar no Android",
    steps: [
      { id: "menu", text: "Abra o menu do navegador", symbol: EllipsisVertical },
      {
        id: "choose",
        text: (
          <>
            Escolha <b>Instalar e criar atalho</b>
          </>
        ),
        detail: "Ou Adicionar à tela inicial",
        symbol: MonitorDown,
      },
      {
        id: "install",
        text: (
          <>
            Toque em <b>Instalar</b>
          </>
        ),
      },
    ],
  },
  "ios-in-app": {
    title: "Abra no Safari",
    steps: [
      { id: "menu", text: "Abra o menu deste app", symbol: Ellipsis },
      {
        id: "browser",
        text: (
          <>
            Escolha <b>Abrir no navegador</b>
          </>
        ),
        detail: "Ou Abrir no Safari",
        symbol: ExternalLink,
      },
      OPEN_HERE_AGAIN,
    ],
  },
  "android-in-app": {
    title: "Abra no Chrome",
    steps: [
      { id: "menu", text: "Abra o menu deste app", symbol: EllipsisVertical },
      {
        id: "browser",
        text: (
          <>
            Escolha <b>Abrir no navegador</b>
          </>
        ),
        detail: "Ou Abrir no Chrome",
        symbol: ExternalLink,
      },
      OPEN_HERE_AGAIN,
    ],
  },
};

export function InstallGuide({ browser, open, onOpenChange }: InstallGuideProps) {
  const { title, steps } = GUIDES[browser];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm [&>[data-slot=dialog-close]]:top-4.5">
        <DialogHeader className="@container min-h-12 flex-row items-center gap-3">
          <span aria-hidden="true" className="shrink-0 @max-[9rem]:hidden">
            <Logo size="lg" showText={false} />
          </span>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <ol className="@container">
          {steps.map(({ id, text, detail, symbol: Symbol }, index) => (
            <li
              key={id}
              className="flex min-h-14 items-center gap-3 py-2 @max-[11rem]:gap-[8px] @max-[11rem]:[&>span[aria-hidden]]:size-[26px]"
            >
              <span
                aria-hidden="true"
                className="flex size-7 shrink-0 items-center justify-center self-start rounded-full bg-primary/15 text-sm font-bold text-primary-text tabular-nums"
              >
                {index + 1}
              </span>
              <span className="min-w-0 flex-1 self-start pt-1 text-base leading-5 @max-[11rem]:pt-0 [&_b]:font-semibold">
                <span className="block">{text}</span>
                {detail !== undefined && (
                  <span className="mt-1 block text-sm leading-5 text-muted-foreground">{detail}</span>
                )}
              </span>
              <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center self-start">
                {Symbol && <Symbol className="size-6" />}
              </span>
            </li>
          ))}
        </ol>
      </DialogContent>
    </Dialog>
  );
}
