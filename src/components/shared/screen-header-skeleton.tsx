"use client";

import { ArrowLeft } from "lucide-react";
import { useScreenBack, useScreenHeaderActions } from "@/components/shared/screen-header-actions";
import { Skeleton } from "@/components/shared/skeleton";
import { Button } from "@/components/ui/button";

export function ScreenHeaderSkeleton({ onBack }: { onBack?: () => void }) {
  const goBack = useScreenBack(onBack);
  const shellActions = useScreenHeaderActions();

  return (
    <header className="flex min-h-14 items-center gap-2 px-4 py-1.5 compact:py-1">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Voltar"
        className="-ml-2"
        onClick={goBack}
      >
        <ArrowLeft className="size-5" />
      </Button>
      <span className="flex size-11 shrink-0 items-center justify-center">
        <Skeleton className="size-8 rounded-full" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Skeleton className="h-4.5 w-40 max-w-full" />
        <Skeleton className="h-3 w-24 max-w-full" />
      </div>
      {shellActions && <div className="-mr-2 flex shrink-0 items-center gap-1">{shellActions}</div>}
    </header>
  );
}
