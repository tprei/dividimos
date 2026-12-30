import { SectionCard } from "@/shared/ui/section-card";
import { Skeleton } from "@/shared/ui/skeleton";

/** Atividade while its events load: a day, then a card per group. */
export function ActivityListSkeleton() {
  return (
    <div role="status" aria-label="Carregando" className="mx-auto max-w-lg space-y-3 px-4 pt-2 pb-6 md:max-w-2xl">
      <div className="flex h-6 items-center">
        <Skeleton className="h-4 w-12" />
      </div>
      {[3, 1].map((rows) => (
        <SectionCard key={rows} aria-hidden="true">
          <div className="flex min-h-12 items-center gap-3 px-3 py-2">
            <Skeleton className="size-8 shrink-0 rounded-group-mark" />
            <Skeleton className="h-4 w-36 max-w-full" />
          </div>
          <div className="divide-y divide-border border-t border-border">
            {Array.from({ length: rows }, (_, row) => (
              <div key={row} className="flex items-center gap-3 px-3 py-2.5">
                <Skeleton className="size-8 shrink-0 rounded-full" />
                <div className="min-w-0 flex-1">
                  <div className="flex h-6 items-center justify-between gap-3">
                    <Skeleton className="h-4 w-32 max-w-full" />
                    <Skeleton className="h-4 w-16 shrink-0" />
                  </div>
                  <div className="flex h-5 items-center justify-between gap-3">
                    <Skeleton className="h-3 w-24 max-w-full" />
                    <Skeleton className="h-3 w-20 shrink-0" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      ))}
    </div>
  );
}
