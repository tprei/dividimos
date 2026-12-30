"use client";

import { ArrowLeft } from "lucide-react";
import { HeroChromeButton } from "@/shared/ui/hero-chrome-button";
import { FaceScenery } from "@/shared/ui/scenery/face-scenery";
import { Skeleton } from "@/shared/ui/skeleton";

export function PersonSkeleton({ onBack }: { onBack: () => void }) {
  return (
    <div className="mx-auto max-w-lg pb-6 md:max-w-2xl md:px-4 md:pt-4">
      <div className="relative isolate h-64 overflow-hidden compact:h-40 md:rounded-3xl">
        <FaceScenery className="h-full">
          <div className="rounded-full bg-card p-1">
            <Skeleton className="size-22 rounded-full" />
          </div>
        </FaceScenery>
        <HeroChromeButton label="Voltar" align="left" onClick={onBack}>
          <ArrowLeft className="size-5" />
        </HeroChromeButton>
      </div>
      <div role="status" aria-label="Carregando">
        <div className="flex flex-col items-center px-4 pt-1">
          <div className="flex h-8 items-center">
            <Skeleton className="h-6 w-40" />
          </div>
          <div className="flex h-5 items-center">
            <Skeleton className="h-4 w-28" />
          </div>
        </div>
        <div className="space-y-6 px-4 pt-4 md:px-0">
          <div className="space-y-3">
            <div className="flex min-h-21 items-center justify-between gap-4 rounded-2xl border bg-card p-4">
              <div>
                <div className="flex h-5 items-center">
                  <Skeleton className="h-3.5 w-24" />
                </div>
                <div className="flex h-8 items-center">
                  <Skeleton className="h-6 w-32" />
                </div>
              </div>
              <Skeleton className="h-11 w-24 rounded-panel" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[1, 2].map((action) => (
                <Skeleton key={action} className="h-13 rounded-panel" />
              ))}
            </div>
          </div>
          <div>
            <div className="flex min-h-8 items-center pb-1">
              <Skeleton className="h-5 w-24" />
            </div>
            <div className="divide-y divide-border overflow-hidden rounded-2xl border bg-card">
              {[1, 2].map((row) => (
                <div key={row} className="flex items-center gap-3 px-3 py-2.5">
                  <Skeleton className="size-8 shrink-0 rounded-group-mark" />
                  <div className="min-w-0 flex-1">
                    <div className="flex h-5 items-center">
                      <Skeleton className="h-4 w-36 max-w-full" />
                    </div>
                    <div className="flex h-4 items-center">
                      <Skeleton className="h-3 w-20 max-w-full" />
                    </div>
                  </div>
                  <Skeleton className="h-4 w-16 shrink-0" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
