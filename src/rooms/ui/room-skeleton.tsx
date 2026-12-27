import { ArrowLeft } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Skeleton } from "@/shared/ui/skeleton";

export function RoomSkeleton({ onBack }: { onBack?: () => void }) {
  return (
    <main className="mx-auto flex min-h-full w-full max-w-lg flex-col md:max-w-2xl">
      <header className="flex min-h-14 items-center gap-2 px-4 py-1.5 compact:py-1">
        {onBack && (
          <Button variant="ghost" size="icon" aria-label="Voltar" className="-ml-2" onClick={onBack}>
            <ArrowLeft className="size-5" />
          </Button>
        )}
        <div className="min-w-0 flex-1 space-y-1.5">
          <Skeleton className="h-5 w-48 max-w-full" />
          <Skeleton className="h-3 w-32 max-w-full" />
        </div>
      </header>
      <div role="status" aria-label="Carregando sala…" className="flex flex-1 flex-col">
        <div className="flex-1 px-4 pt-2 pb-4">
          <div className="divide-y divide-border rounded-2xl border bg-card">
            {[1, 2, 3, 4, 5].map((item) => (
              <div key={item} className="flex min-h-16 items-center gap-3 px-3.5 py-2">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-36 max-w-full" />
                  <Skeleton className="h-3 w-20" />
                </div>
                <Skeleton className="size-10 shrink-0 rounded-full" />
              </div>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-between gap-4 border-t px-4 py-3">
          <div className="space-y-1.5">
            <Skeleton className="h-3 w-16" />
            <Skeleton className="h-5 w-24" />
          </div>
          <Skeleton className="h-12 w-40 rounded-xl" />
        </div>
      </div>
    </main>
  );
}
