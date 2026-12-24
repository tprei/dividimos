"use client";

import { CHAT_MESSAGE_LABELS } from "@/conversations/domain/message-copy";
import { clockTime } from "@/shared/kernel/dates";
import { cn } from "@/shared/ui/cn";

type ChatBubbleMessage = { createdAt: string } & (
  | { erased: false; content: string; status?: never }
  | { erased: true; content: null; status?: never }
  | { erased: false; content: null; status: "locked" | "invalid" }
);

interface ChatMessageBubbleProps {
  message: ChatBubbleMessage;
  isOwn: boolean;
  senderLabel?: string;
  /** The gutter over this message already says its minute. */
  timeShown?: boolean;
}

export function ChatMessageBubble({ message, isOwn, senderLabel, timeShown = false }: ChatMessageBubbleProps) {
  const status = message.erased ? "erased" : message.status;

  return (
    <div className="flex min-w-0 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 motion-safe:duration-200">
      <div
        className={cn(
          "relative min-w-0 max-w-[85%] rounded-panel border px-2.5 py-1.5",
          isOwn
            ? "ml-auto rounded-br-tight border-primary/25 bg-primary/15"
            : "rounded-tl-tight border-border bg-card",
        )}
      >
        {senderLabel && (
          <p className="truncate text-xs font-semibold text-muted-foreground">{senderLabel}</p>
        )}
        <p className={cn(
          "whitespace-pre-wrap wrap-anywhere text-base leading-snug md:text-sm",
          status !== undefined && "italic text-muted-foreground",
        )}>
          {status === undefined ? message.content : CHAT_MESSAGE_LABELS[status]}
          {!timeShown && <span aria-hidden="true" className="inline-block w-11" />}
        </p>
        {!timeShown && (
          <time
            dateTime={message.createdAt}
            className="absolute right-2 bottom-1 text-2xs leading-4 tabular-nums text-muted-foreground"
          >
            {clockTime(message.createdAt)}
          </time>
        )}
      </div>
    </div>
  );
}
