"use client";

import { useEffect, useEffectEvent, useId, useRef, useState, type FocusEvent, type ReactNode } from "react";
import { PillButton } from "@/shared/ui/pill-button";
import { cn } from "@/shared/ui/cn";

interface RoomNoticeAction {
  actionLabel: string;
  actionIcon?: ReactNode;
  actionPending?: boolean;
  onAction: () => void;
}

interface RoomNoticeWithoutAction {
  actionLabel?: never;
  actionIcon?: never;
  actionPending?: never;
  onAction?: never;
}

export type RoomNoticeProps = {
  icon: ReactNode;
  children: ReactNode;
  durationMs: number;
  onDone: () => void;
  className?: string;
} & (RoomNoticeAction | RoomNoticeWithoutAction);

/** The notice shown over the footer. `itemId` is the item its action changes. */
export type RoomBoardNotice = RoomNoticeProps & { id: string | number; itemId?: string };

export function RoomNotice({
  icon,
  children,
  actionLabel,
  actionIcon,
  actionPending,
  onAction,
  durationMs,
  onDone,
  className,
}: RoomNoticeProps) {
  const messageId = useId();
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [touched, setTouched] = useState(false);
  const remainingMs = useRef<number | null>(durationMs);
  const finish = useEffectEvent(onDone);
  const held = hovered || focused || touched || actionPending === true;

  useEffect(() => {
    const left = remainingMs.current;
    if (held || left === null) return;
    const startedAt = Date.now();
    const timer = window.setTimeout(() => {
      remainingMs.current = null;
      finish();
    }, left);
    return () => {
      window.clearTimeout(timer);
      if (remainingMs.current !== null) {
        remainingMs.current = Math.max(0, left - (Date.now() - startedAt));
      }
    };
  }, [held]);

  const handleBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    setFocused(false);
  };

  return (
    <div
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") setHovered(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== "touch") setHovered(false);
      }}
      onTouchStart={() => setTouched(true)}
      onTouchEnd={(event) => setTouched(event.targetTouches.length > 0)}
      onTouchCancel={(event) => setTouched(event.targetTouches.length > 0)}
      onFocus={() => setFocused(true)}
      onBlur={handleBlur}
      className={cn(
        "flex min-h-11 min-w-0 items-center gap-2 rounded-xl bg-muted px-3 py-2 text-xs",
        "motion-safe:transition-[opacity,translate] motion-safe:duration-200 motion-safe:ease-out motion-safe:starting:translate-y-2 motion-safe:starting:opacity-0",
        className,
      )}
    >
      <span aria-hidden="true" className="flex shrink-0 text-primary-text [&>svg]:size-4">
        {icon}
      </span>
      <span id={messageId} role="status" className="min-w-0 flex-1 break-words">
        {children}
      </span>
      {actionLabel !== undefined && (
        <PillButton tone="outline" pending={actionPending} onClick={onAction} aria-describedby={messageId} className="-my-2 -mr-1.5">
          {actionIcon && <span aria-hidden="true" className="inline-flex [&>svg]:size-3.5">{actionIcon}</span>}
          {actionLabel}
        </PillButton>
      )}
    </div>
  );
}
