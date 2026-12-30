"use client";

import { ArrowLeft, Download } from "lucide-react";
import { useContext, type ReactNode } from "react";
import { InstallContext, type Install } from "@/shared/device/install";
import { PillButton } from "@/shared/ui/pill-button";
import { Button } from "@/shared/ui/button";
import { Logo } from "@/shared/ui/logo";
import { cn } from "@/shared/ui/cn";
import { useScreenHeaderActions } from "./screen-header-actions";
import { useScreenBack } from "@/shared/ui/screen-header-actions";

function InstallPill({ install }: { install: Pick<Install, "pending" | "start"> }) {
  return (
    <PillButton tone="primary" pending={install.pending} onClick={() => void install.start()}>
      {!install.pending && <Download aria-hidden="true" />}
      <span className="text-foreground">{install.pending ? "Instalando…" : "Instalar"}</span>
    </PillButton>
  );
}

export interface HomeHeaderProps {
  installHint?: boolean;
  children: ReactNode;
}

export function HomeHeader({ installHint = false, children }: HomeHeaderProps) {
  const install = useContext(InstallContext);
  return (
    <header className={cn("flex items-center justify-between pt-4 compact:pt-2", install && "@container flex-wrap")}>
      <div
        className={cn(
          "large-text:[&_span]:hidden",
          install && "@max-[22.375rem]:[&_span]:hidden",
          install?.pending && "[&_span]:hidden",
        )}
      >
        <Logo size="sm" />
      </div>
      <div
        className={cn(
          "flex items-center gap-1",
          install && "-mr-2 ml-auto large-text:gap-0 large-text:[&>*+*]:size-[44px]",
        )}
      >
        {install && (
          <div className="relative">
            <InstallPill install={install} />
            {installHint && (
              <span
                aria-hidden="true"
                className="absolute -bottom-2.5 left-1/2 size-3 -translate-x-1/2 rotate-45 border-t border-l border-primary bg-card"
              />
            )}
          </div>
        )}
        {children}
      </div>
      {install && installHint && (
        <div role="status" className="mt-1 flex basis-full justify-center">
          <span className="rounded-panel border border-primary bg-card px-3 py-2 text-center text-sm font-semibold text-balance text-card-foreground shadow-lg">
            Abra o Dividimos direto da tela inicial
          </span>
        </div>
      )}
    </header>
  );
}

export interface ScreenHeaderProps {
  title: string;
  subtitle?: string;
  wrapsSubtitle?: boolean;
  titleBadge?: ReactNode;
  back?: boolean;
  onBack?: () => void;
  backDisabled?: boolean;
  leading?: ReactNode;
  action?: ReactNode;
  /** Makes the title column a button; the screen supplies its own label. */
  onTitleClick?: () => void;
  titleClickLabel?: string;
}

export function ScreenHeader({
  title,
  subtitle,
  wrapsSubtitle = false,
  titleBadge,
  back = false,
  onBack,
  backDisabled = false,
  leading,
  action,
  onTitleClick,
  titleClickLabel,
}: ScreenHeaderProps) {
  const goBack = useScreenBack(onBack);
  const tabActions = useScreenHeaderActions();
  const install = useContext(InstallContext);
  const showInstall = !back && install !== null && tabActions !== null;
  // Screens with a back arrow give the room to their title; the bell waits on the main tabs.
  const shellActions = back ? null : tabActions;
  const titleBelow = leading ? "large-text:max-[360px]:order-last large-text:max-[360px]:basis-full" : "";
  const titleColumn = (
    <>
      <div className="flex min-w-0 items-center gap-2 [&>*:not(h1)]:shrink-0">
        <h1 title={title} className="line-clamp-2 min-w-0 pr-px text-lg leading-6 font-bold tracking-tight break-words">
          {title}
        </h1>
        {titleBadge}
      </div>
      {subtitle && (
        <p
          title={subtitle}
          className={cn(
            "text-xs leading-4 text-muted-foreground",
            wrapsSubtitle ? "line-clamp-3 break-words" : "truncate",
          )}
        >
          {subtitle}
        </p>
      )}
    </>
  );
  return (
    <header
      className={cn(
        "flex min-h-14 items-center gap-2 px-4 py-1.5 compact:py-1",
        leading && "large-text:max-[360px]:flex-wrap",
        showInstall && "flex-wrap gap-y-0",
      )}
    >
      {back && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Voltar"
          className="-ml-2"
          disabled={backDisabled}
          onClick={goBack}
        >
          <ArrowLeft className="size-5" />
        </Button>
      )}
      {leading}
      {onTitleClick ? (
        <button
          type="button"
          className={cn(
            "min-h-11 min-w-0 flex-1 rounded-lg text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            titleBelow,
          )}
          onClick={onTitleClick}
          aria-label={titleClickLabel}
        >
          {titleColumn}
        </button>
      ) : (
        <div className={cn("min-w-0 flex-1", titleBelow, showInstall && "basis-auto")}>{titleColumn}</div>
      )}
      {(action || shellActions) && (
        <div
          className={cn(
            "-mr-2 flex shrink-0 items-center gap-1",
            leading && "large-text:max-[360px]:ml-auto",
            showInstall && "ml-auto large-text:[&>[data-slot=button]]:size-[44px]",
          )}
        >
          {showInstall && <InstallPill install={install} />}
          {action}
          {shellActions}
        </div>
      )}
    </header>
  );
}
