import { ScreenHeaderSkeleton } from "@/components/shared/screen-header-skeleton";
import { Skeleton } from "@/components/shared/skeleton";
import { cn } from "@/lib/utils";

const BUBBLES = [
  { own: false, width: "w-3/5", height: "h-12" },
  { own: true, width: "w-2/5", height: "h-9" },
  { own: false, width: "w-3/4", height: "h-16" },
  { own: false, width: "w-1/3", height: "h-9" },
  { own: true, width: "w-1/2", height: "h-12" },
];

export function ChatThreadSkeleton() {
  return (
    <div
      role="status"
      aria-label="Carregando mensagens"
      className="flex min-h-0 flex-1 flex-col justify-end gap-2.5 overflow-hidden px-4 pb-3"
    >
      {BUBBLES.map((bubble, index) => (
        <div key={index} className={cn("flex", bubble.own && "justify-end")}>
          <Skeleton
            className={cn(
              bubble.width,
              bubble.height,
              "rounded-panel",
              bubble.own ? "rounded-br-tight" : "rounded-tl-tight",
            )}
          />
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
      <div data-slot="chat-composer" aria-hidden="true" className="flex items-center gap-2 border-t border-border px-4 py-2">
        <Skeleton className="h-11 flex-1 rounded-full" />
        <Skeleton className="size-11 rounded-full" />
      </div>
    </div>
  );
}
