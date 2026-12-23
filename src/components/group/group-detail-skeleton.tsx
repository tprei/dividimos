"use client";

import { useRouter } from "next/navigation";
import { ScreenHeaderSkeleton } from "@/components/shared/screen-header-skeleton";
import { Skeleton } from "@/components/shared/skeleton";
import { SectionCard } from "@/components/ui/section-card";

const TRANSFER_ROWS = [1, 2];

export function GroupDetailSkeleton() {
  const router = useRouter();
  return (
    <div className="mx-auto max-w-lg pb-6 md:max-w-2xl">
      <ScreenHeaderSkeleton onBack={() => router.push("/app/groups")} />
      <div className="px-4">
        <Skeleton className="mt-5 h-12.5 rounded-panel" />
        <div role="status" aria-label="Carregando grupo" className="mt-4 space-y-5">
          <Skeleton className="h-5 w-44" />
          <div className="grid items-start gap-6 md:grid-cols-2">
            <div className="min-w-0">
              <div className="flex min-h-8 items-center pb-1">
                <Skeleton className="h-5 w-36" />
              </div>
              <SectionCard className="divide-y divide-border">
                {TRANSFER_ROWS.map((row) => (
                  <div key={row} className="flex min-h-11 items-center gap-2 px-3 py-2">
                    <Skeleton className="size-6 shrink-0 rounded-full" />
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="ml-auto h-4 w-16" />
                  </div>
                ))}
              </SectionCard>
            </div>
            <Skeleton className="h-40 rounded-2xl" />
          </div>
        </div>
      </div>
    </div>
  );
}
