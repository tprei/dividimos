"use client";

import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { BrandMark } from "@/shared/ui/brand-mark";
import type { MiniatureKind } from "@/shared/ui/miniature";
import { Button } from "@/shared/ui/button";
import { MessageMiniature, StateMessage } from "@/shared/ui/state-message";

interface SyncErrorStateProps {
  message: string;
  onRetry: () => void;
  /** Defaults to a generic read failure. */
  title?: string;
  /** True while the retry read is in flight. */
  retrying?: boolean;
  miniature?: MiniatureKind;
  /** A way out for a whole page that may keep failing. */
  children?: ReactNode;
}

/**
 * Shown when a read failed and there is nothing trustworthy to display. It is
 * deliberately not an empty state: an empty list and a failed read mean
 * different things to the user.
 */
export function SyncErrorState({
  message,
  onRetry,
  title = "Não foi possível carregar",
  retrying,
  miniature,
  children,
}: SyncErrorStateProps) {
  return (
    <StateMessage
      art={
        miniature ? (
          <MessageMiniature kind={miniature} />
        ) : (
          <BrandMark from="logo" state="offline" className="size-14" />
        )
      }
      title={title}
      message={message}
      alert
    >
      <Button onClick={onRetry} pending={retrying} pendingLabel="Tentando…">
        <RefreshCw aria-hidden="true" />
        Tentar novamente
      </Button>
      {children}
    </StateMessage>
  );
}
