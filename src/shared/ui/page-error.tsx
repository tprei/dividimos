"use client";

import Link from "next/link";
import { useEffect } from "react";
import { buttonVariants } from "@/shared/ui/button-variants";
import { SyncErrorState } from "@/shared/ui/sync-error-state";

export interface PageErrorProps {
  /** Which part of the app broke, for the console. */
  area: string;
  error: Error;
  reset: () => void;
  home: "/" | "/app";
}

/** A whole page that broke while rendering. */
export function PageError({ area, error, reset, home }: PageErrorProps) {
  useEffect(() => {
    console.error(`[${area}]`, error);
  }, [area, error]);

  return (
    <div className="flex min-h-full flex-1 flex-col items-center justify-center">
      <SyncErrorState message="Tente de novo em instantes." onRetry={reset}>
        <Link href={home} className={buttonVariants({ variant: "ghost" })}>
          Ir pro início
        </Link>
      </SyncErrorState>
    </div>
  );
}
