"use client";

import { X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/shared/ui/button";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { ScreenHeaderActionsContext, useLeaveScreen, useScreenBack } from "@/shared/ui/screen-header-actions";
import { SectionCard } from "@/shared/ui/section-card";
import { Skeleton } from "@/shared/ui/skeleton";

export function NewExpenseStepSkeleton() {
  return (
    <div role="status" aria-label="Carregando" className="space-y-3">
      <SectionCard className="space-y-2 p-3">
        <Skeleton className="h-12 rounded-lg" />
        <div className="flex gap-2">
          <Skeleton className="h-14 flex-1 rounded-lg" />
          <Skeleton className="h-14 w-18 shrink-0 rounded-lg" />
        </div>
        <div className="flex h-11 items-center px-2">
          <Skeleton className="h-4 w-20" />
        </div>
      </SectionCard>
      <div className="grid grid-cols-3 gap-2">
        {[1, 2, 3].map((shortcut) => (
          <Skeleton key={shortcut} className="h-12 rounded-lg" />
        ))}
      </div>
    </div>
  );
}

function SkeletonFrame({ title, children }: { title: string; children: ReactNode }) {
  const leave = useScreenBack(useLeaveScreen("/app"));
  return (
    <div className="mx-auto w-full max-w-lg pb-[max(1.5rem,env(safe-area-inset-bottom))] md:max-w-2xl">
      <ScreenHeaderActionsContext.Provider value={null}>
        <ScreenHeader
          title={title}
          action={
            <Button variant="ghost" size="icon" aria-label="Fechar" onClick={leave}>
              <X className="size-5" />
            </Button>
          }
        />
      </ScreenHeaderActionsContext.Provider>
      <div className="px-4 pt-3">{children}</div>
    </div>
  );
}

export function NewExpenseSkeleton() {
  return (
    <SkeletonFrame title="Nova conta">
      <NewExpenseStepSkeleton />
    </SkeletonFrame>
  );
}

export function EditExpenseSkeleton() {
  return (
    <SkeletonFrame title="Editar conta">
      <div role="status" aria-label="Carregando conta" className="space-y-4">
        <SectionCard>
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="space-y-2">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-4 w-16" />
            </div>
            <Skeleton className="h-6 w-24" />
          </div>
          {[1, 2, 3].map((line) => (
            <div key={line} className="flex min-h-14 items-center gap-3 border-t border-border px-4">
              <Skeleton className="h-4 w-13" />
              <Skeleton className="size-8 rounded-full" />
              <Skeleton className="h-4 w-28" />
            </div>
          ))}
        </SectionCard>
        <Skeleton className="h-12 rounded-lg" />
      </div>
    </SkeletonFrame>
  );
}
