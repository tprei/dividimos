"use client";

import { ShieldAlert } from "lucide-react";
import { formatChatTime } from "@/components/chat/chat-rail-row";
import { Button } from "@/components/ui/button";

export interface SecurityCodeChangedNoticeProps {
  name: string;
  at?: string;
  onShowCode: () => void;
}

export function SecurityCodeChangedNotice({ name, at, onShowCode }: SecurityCodeChangedNoticeProps): React.JSX.Element {
  return (
    <div className="flex min-h-6 items-baseline gap-2">
      <p className="min-w-0 flex-1 text-xs leading-5 break-words text-muted-foreground">
        <ShieldAlert aria-hidden="true" className="mr-1 inline size-3.5 -translate-y-px align-middle text-warning-text" />
        O código de segurança de {name} mudou ·{" "}
        <Button
          type="button"
          variant="link"
          className="inline h-auto px-0 align-baseline text-xs"
          aria-label={`Ver código de segurança de ${name}`}
          onClick={onShowCode}
        >
          Ver código
        </Button>
      </p>
      {at && (
        <time dateTime={at} className="shrink-0 text-2xs leading-4 tabular-nums text-muted-foreground">
          {formatChatTime(at)}
        </time>
      )}
    </div>
  );
}
