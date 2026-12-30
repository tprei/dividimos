import type { ReactNode } from "react";
import { cn } from "@/shared/ui/cn";

export const roomFooterActionClass = "h-12 px-5 text-base font-semibold [&_svg:not([class*='size-'])]:size-5";

export function RoomFooter({
  sentence,
  summary,
  action,
}: {
  sentence?: ReactNode;
  summary: ReactNode;
  action: ReactNode;
}) {
  return (
    <footer
      className={cn(
        "border-t bg-background/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur",
        !sentence && "pt-3",
      )}
    >
      <div className="mx-auto max-w-lg md:max-w-2xl">
        {sentence}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="min-w-0 grow-[999]">{summary}</div>
          {action && <div className="flex grow [&>*]:grow">{action}</div>}
        </div>
      </div>
    </footer>
  );
}
