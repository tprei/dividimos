import { Skeleton } from "@/components/shared/skeleton";

export function RoomSkeleton() {
  return (
    <main className="mx-auto w-full max-w-lg md:max-w-2xl">
      <div role="status" aria-label="Carregando sala…" className="space-y-6 px-4 pb-8">
        <div className="flex min-h-14 flex-col justify-center gap-1.5 py-1.5">
          <Skeleton className="h-5 w-48 max-w-full" />
          <Skeleton className="h-3 w-32 max-w-full" />
        </div>
        <div className="flex gap-2 overflow-hidden">
          {[1, 2, 3].map((person) => <Skeleton key={person} className="h-9 w-24 shrink-0 rounded-full" />)}
        </div>
        <div className="divide-y divide-border rounded-2xl border bg-card">
          {[1, 2, 3, 4].map((item) => (
            <div key={item} className="flex min-h-16 items-center gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1 space-y-1.5">
                <Skeleton className="h-4 w-36 max-w-full" />
                <Skeleton className="h-3 w-20" />
              </div>
              <Skeleton className="h-11 w-28 shrink-0 rounded-full" />
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
