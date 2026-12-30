import { Skeleton } from "@/shared/ui/skeleton";

/** The boxes of an account with no backup and one phone, the most common one. */
export function SecurityPlaceholder() {
  return (
    <>
      <div className="rounded-2xl border bg-card">
        <div className="flex gap-3 px-4 py-3">
          <Skeleton className="size-5 shrink-0" />
          <div className="flex-1 space-y-1.5 py-px">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-4 w-56 max-w-full" />
            <Skeleton className="h-4 w-36" />
          </div>
        </div>
        <div className="border-t p-4">
          <Skeleton className="h-11 rounded-panel" />
        </div>
      </div>
      <h3 className="mt-5 mb-2 text-sm font-semibold text-muted-foreground">Aparelhos conectados</h3>
      <Skeleton className="h-14.5 rounded-2xl" />
    </>
  );
}
