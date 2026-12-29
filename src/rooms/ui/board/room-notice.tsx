"use client";

import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { cn } from "@/shared/ui/cn";

export interface RoomNoticeProps {
  icon: ReactNode;
  children: ReactNode;
  durationMs: number;
  onDone: () => void;
  className?: string;
}

export type RoomBoardNotice = RoomNoticeProps & { id: string | number };

export function RoomNotice({ icon, children, durationMs, onDone, className }: RoomNoticeProps) {
  const [hovered, setHovered] = useState(false);
  const [touched, setTouched] = useState(false);
  const remainingMs = useRef<number | null>(durationMs);
  const finish = useEffectEvent(onDone);
  const held = hovered || touched;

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
      className={cn(
        "flex min-h-11 min-w-0 items-center gap-2 rounded-xl bg-muted px-3 py-2 text-xs",
        "motion-safe:transition-[opacity,translate] motion-safe:duration-200 motion-safe:ease-out motion-safe:starting:translate-y-2 motion-safe:starting:opacity-0",
        className,
      )}
    >
      <span aria-hidden="true" className="flex shrink-0 text-primary-text [&>svg]:size-4">
        {icon}
      </span>
      <span role="status" className="min-w-0 flex-1 break-words">
        {children}
      </span>
    </div>
  );
}
