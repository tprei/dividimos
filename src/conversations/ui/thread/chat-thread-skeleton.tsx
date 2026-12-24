import { ScreenHeaderSkeleton } from "@/shared/ui/screen-header-skeleton";
import { Skeleton } from "@/shared/ui/skeleton";
import { cn } from "@/shared/ui/cn";

const ROWS = [
  { own: false, width: "w-3/5", height: "h-12" },
  { own: false, width: "w-full", height: "h-15" },
  { own: true, width: "w-2/5", height: "h-9" },
  { own: false, width: "w-full", height: "h-15" },
  { own: true, width: "w-1/2", height: "h-12" },
];

export function ChatThreadSkeleton() {
  return (
    <div
      role="status"
      aria-label="Carregando mensagens"
      className="flex min-h-0 flex-1 flex-col justify-end gap-2 overflow-hidden px-4 pb-4"
    >
      {ROWS.map((row, index) => (
        <div key={index} className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-x-2">
          <Skeleton className="size-8 justify-self-center rounded-full" />
          <Skeleton className={cn(row.width, row.height, "rounded-panel", row.own && "ml-auto")} />
        </div>
      ))}
    </div>
  );
}

export function ChatScreenSkeleton() {
  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-lg flex-col md:max-w-2xl">
      <ScreenHeaderSkeleton />
      <ChatThreadSkeleton />
      <div data-slot="chat-composer" aria-hidden="true" className="border-t border-border bg-surface px-3 py-2">
        <Skeleton className="h-13 rounded-3xl" />
      </div>
    </div>
  );
}
