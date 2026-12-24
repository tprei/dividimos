import type { ReactNode } from "react";

export const roomFooterActionClass = "h-12 px-5 text-base font-semibold [&_svg:not([class*='size-'])]:size-5";

export function RoomFooter({ summary, action, status }: { summary?: ReactNode; action?: ReactNode; status?: ReactNode }) {
  return (
    <footer className="border-t bg-background/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
      <div className="mx-auto max-w-lg md:max-w-2xl">
        {status}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {summary && <div className="min-w-0 grow-[999]">{summary}</div>}
          {action && <div className="flex grow [&>*]:grow">{action}</div>}
        </div>
      </div>
    </footer>
  );
}
