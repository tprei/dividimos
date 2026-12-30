import type { ReactNode } from "react";
import { cn } from "@/shared/ui/cn";

export interface EventLinesProps {
  /** A 16px icon before the title. It steps aside where large text leaves the words no room. */
  icon?: ReactNode;
  title: ReactNode;
  struck?: boolean;
  /** Right side of the first line. */
  amount?: ReactNode;
  detail?: ReactNode;
  /** Right side of the second line. */
  note?: ReactNode;
}

const LINE = "flex flex-wrap items-baseline gap-x-3";
const TEXT = "max-w-full grow wrap-break-word";
const END = "ml-auto max-w-full text-right tabular-nums";

/** Two lines of an event. A side that does not fit drops under the other one, so neither is ever cut. */
export function EventLines({ icon, title, struck = false, amount, detail, note }: EventLinesProps) {
  return (
    <span className="@container block">
      <span className="flex gap-2">
        {icon != null && (
          <span aria-hidden="true" className="flex h-6 shrink-0 items-center @max-[10rem]:hidden [&>svg]:size-4">
            {icon}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className={cn(LINE, "text-base leading-6 font-semibold")}>
            <span className={cn(TEXT, "w-min", struck && "text-muted-foreground line-through")}>{title}</span>
            {amount != null && <span className={END}>{amount}</span>}
          </span>
          {(detail != null || note != null) && (
            <span className={cn(LINE, "text-sm leading-5 text-muted-foreground")}>
              {detail != null && <span className={TEXT}>{detail}</span>}
              {note != null && <span className={END}>{note}</span>}
            </span>
          )}
        </span>
      </span>
    </span>
  );
}
