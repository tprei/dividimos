"use client";

import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";
import { useScreenHeaderActions } from "./screen-header-actions";
import { useScreenBack } from "@/shared/ui/screen-header-actions";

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
  // Screens with a back arrow give the room to their title; the bell waits on the main tabs.
  const shellActions = back ? null : tabActions;
  const titleBelow = leading ? "large-text:max-[360px]:order-last large-text:max-[360px]:basis-full" : "";
  const titleColumn = (
    <>
      <div className="flex min-w-0 items-center gap-2 [&>*:not(h1)]:shrink-0">
        <h1 title={title} className="line-clamp-2 min-w-0 pr-px text-lg leading-6 font-bold tracking-tight break-words">{title}</h1>
        {titleBadge}
      </div>
      {subtitle && (
        <p
          title={subtitle}
          className={cn("text-xs leading-4 text-muted-foreground", wrapsSubtitle ? "line-clamp-3 break-words" : "truncate")}
        >
          {subtitle}
        </p>
      )}
    </>
  );
  return (
    <header className={cn("flex min-h-14 items-center gap-2 px-4 py-1.5 compact:py-1", leading && "large-text:max-[360px]:flex-wrap")}>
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
          className={cn("min-h-11 min-w-0 flex-1 rounded-lg text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50", titleBelow)}
          onClick={onTitleClick}
          aria-label={titleClickLabel}
        >
          {titleColumn}
        </button>
      ) : (
        <div className={cn("min-w-0 flex-1", titleBelow)}>{titleColumn}</div>
      )}
      {(action || shellActions) && (
        <div className={cn("-mr-2 flex shrink-0 items-center gap-1", leading && "large-text:max-[360px]:ml-auto")}>
          {action}
          {shellActions}
        </div>
      )}
    </header>
  );
}
