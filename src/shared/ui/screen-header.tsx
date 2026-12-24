"use client";

import { ArrowLeft } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/shared/ui/button";
import { useScreenHeaderActions } from "./screen-header-actions";
import { useScreenBack } from "@/shared/ui/screen-header-actions";

export interface ScreenHeaderProps {
  title: string;
  subtitle?: string;
  titleBadge?: ReactNode;
  back?: boolean;
  onBack?: () => void;
  leading?: ReactNode;
  action?: ReactNode;
  /** Makes the title column a button; the screen supplies its own label. */
  onTitleClick?: () => void;
  titleClickLabel?: string;
}

export function ScreenHeader({
  title,
  subtitle,
  titleBadge,
  back = false,
  onBack,
  leading,
  action,
  onTitleClick,
  titleClickLabel,
}: ScreenHeaderProps) {
  const goBack = useScreenBack(onBack);
  const tabActions = useScreenHeaderActions();
  // Screens with a back arrow give the room to their title; the bell waits on the main tabs.
  const shellActions = back ? null : tabActions;
  const titleColumn = (
    <>
      <div className="flex min-w-0 items-center gap-2 [&>*:not(h1)]:shrink-0">
        <h1 title={title} className="line-clamp-2 min-w-0 pr-px text-lg leading-6 font-bold tracking-tight break-words">{title}</h1>
        {titleBadge}
      </div>
      {subtitle && <p title={subtitle} className="truncate text-xs leading-4 text-muted-foreground">{subtitle}</p>}
    </>
  );
  return (
    <header className="flex min-h-14 items-center gap-2 px-4 py-1.5 compact:py-1">
      {back && (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Voltar"
          className="-ml-2"
          onClick={goBack}
        >
          <ArrowLeft className="size-5" />
        </Button>
      )}
      {leading}
      {onTitleClick ? (
        <button
          type="button"
          className="min-h-11 min-w-0 flex-1 rounded-lg text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          onClick={onTitleClick}
          aria-label={titleClickLabel}
        >
          {titleColumn}
        </button>
      ) : (
        <div className="min-w-0 flex-1">{titleColumn}</div>
      )}
      {(action || shellActions) && (
        <div className="-mr-2 flex shrink-0 items-center gap-1">
          {action}
          {shellActions}
        </div>
      )}
    </header>
  );
}
