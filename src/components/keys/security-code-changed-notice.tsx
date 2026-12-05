"use client";

import { Info } from "lucide-react";
import { formatChatTime } from "@/components/chat/chat-rail-row";

export interface SecurityCodeChangedNoticeProps {
  name: string;
  at?: string;
}

export function SecurityCodeChangedNotice({ name, at }: SecurityCodeChangedNoticeProps): React.JSX.Element {
  return (
    <div className="flex items-center gap-2">
      <p className="min-w-0 flex-1 text-xs leading-5 break-words text-muted-foreground">
        <Info aria-hidden="true" className="mr-1 inline size-3.5 -translate-y-px align-middle text-warning-text" />
        {name} está com chaves novas na conta
      </p>
      {at && (
        <time dateTime={at} className="shrink-0 text-2xs leading-4 tabular-nums text-muted-foreground">
          {formatChatTime(at)}
        </time>
      )}
    </div>
  );
}
