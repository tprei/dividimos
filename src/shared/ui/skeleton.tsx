import { BrandMark } from "@/shared/ui/brand-mark";
import { Logo } from "@/shared/ui/logo";
import { cn } from "@/shared/ui/cn";

interface SkeletonProps {
  className?: string;
  /** `static` holds still: a placeholder for something not asked for yet, not something loading. */
  variant?: "shimmer" | "static";
}

export function Skeleton({ className, variant = "shimmer" }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cn("rounded-lg bg-skeleton", variant === "shimmer" && "relative shimmer", className)}
    />
  );
}

export function ContactRowSkeleton() {
  return (
    <div className="flex items-center gap-3 rounded-xl p-2">
      <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
      <div className="flex-1 space-y-1.5">
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="h-3 w-16" />
      </div>
    </div>
  );
}

export function GroupRowSkeleton() {
  return (
    <div className="flex items-center gap-3 px-3 py-2.5">
      <Skeleton className="h-9 w-9 shrink-0 rounded-xl" />
      <div className="flex-1 space-y-1.5">
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-3 w-20" />
      </div>
      <div className="flex -space-x-1.5">
        {[1, 2, 3].map((i) => (
          <Skeleton
            key={i}
           
            className="h-6 w-6 rounded-full border-2 border-card"
          />
        ))}
      </div>
    </div>
  );
}

export function ActivityCardSkeleton() {
  return (
    <div className="flex items-center gap-4 rounded-2xl border bg-card p-4">
      <Skeleton className="h-11 w-11 shrink-0 rounded-xl" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
      </div>
      <div className="space-y-2 text-right">
        <Skeleton className="ml-auto h-4 w-16" />
        <Skeleton className="ml-auto h-4 w-12 rounded-full" />
      </div>
    </div>
  );
}

export function ModalLoadingSkeleton() {
  return (
    <div role="status" aria-label="Carregando" className="flex flex-col items-center justify-center gap-4 py-12">
      <BrandMark state="working" className="size-10" />
      <Skeleton className="h-3.5 w-32" />
    </div>
  );
}

export function BillCardSkeleton() {
  return (
    <div role="status" aria-label="Carregando" className="flex items-center gap-4 rounded-2xl border bg-card p-4">
      <Skeleton className="h-11 w-11 rounded-xl" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-3 w-1/2" />
      </div>
      <div className="space-y-2 text-right">
        <Skeleton className="ml-auto h-4 w-16" />
        <Skeleton className="ml-auto h-4 w-12 rounded-full" />
      </div>
    </div>
  );
}

function DashboardListSkeleton({ leadingClassName, link = false }: { leadingClassName: string; link?: boolean }) {
  return (
    <div>
      <div className="flex min-h-8 items-center justify-between gap-3 pb-1">
        <Skeleton className="h-5 w-28" />
        {link && <Skeleton className="h-4 w-16" />}
      </div>
      <div className="divide-y divide-border overflow-hidden rounded-2xl border bg-card">
        {[1, 2, 3].map((row) => (
          <div key={row} className="flex items-center gap-3 px-3 py-2.5">
            <Skeleton className={cn("shrink-0", leadingClassName)} />
            <div className="min-w-0 flex-1">
              <div className="flex h-5 items-center justify-between gap-3">
                <Skeleton className="h-4 w-32 max-w-full" />
                <Skeleton className="h-4 w-16 shrink-0" />
              </div>
              <div className="flex h-4 items-center justify-between gap-3">
                <Skeleton className="h-3 w-24 max-w-full" />
                <Skeleton className="h-3 w-14 shrink-0" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DashboardSkeleton() {
  return (
    <div className="mx-auto w-full max-w-2xl space-y-6 px-4 pb-8 compact:space-y-3">
      <header className="flex items-center justify-between pt-4 compact:pt-2" aria-hidden="true">
        <Logo size="sm" />
        <div className="flex items-center gap-1">
          {[1, 2, 3].map((action) => <Skeleton key={action} className="size-11 rounded-full" />)}
        </div>
      </header>
      <div role="status" aria-label="Carregando" className="space-y-3 md:grid md:grid-cols-[minmax(0,1fr)_12rem] md:gap-3 md:space-y-0">
        <div className="gradient-mesh rounded-2xl border bg-card p-5">
          <div className="flex flex-wrap-reverse items-end gap-x-3">
            <div className="flex-1">
              <div className="flex h-5 items-center"><Skeleton className="h-4 w-36" /></div>
              <div className="mt-2 flex h-[1.25em] items-center text-4xl"><Skeleton className="h-9 w-44 max-w-full" /></div>
            </div>
            <div className="-mt-1.5 -mr-1.5 ml-auto flex size-11 shrink-0 items-center justify-center"><Skeleton className="size-8 rounded-full" /></div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3 border-t border-border pt-3">
            {[1, 2].map((detail) => (
              <div key={detail}>
                <div className="flex h-4 items-center"><Skeleton className="h-3 w-16" /></div>
                <div className="flex h-5 items-center"><Skeleton className="h-4 w-20" /></div>
              </div>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 md:grid-cols-1 md:content-start">
          {[1, 2, 3].map((action) => (
            <div key={action} className="flex min-h-14 flex-col items-center justify-center gap-1 rounded-panel bg-muted px-2 py-2 md:min-h-11 md:flex-row md:justify-start md:gap-2 md:px-3">
              <Skeleton className="size-4" />
              <Skeleton className="h-4 w-20 max-w-full" />
            </div>
          ))}
        </div>
      </div>
      <div className="space-y-6" aria-hidden="true">
        <DashboardListSkeleton leadingClassName="size-8 rounded-full" />
        <DashboardListSkeleton leadingClassName="size-10 rounded-xl" link />
      </div>
    </div>
  );
}
