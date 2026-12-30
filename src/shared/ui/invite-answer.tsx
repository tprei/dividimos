"use client";

import { useState } from "react";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";

export interface InviteAnswerProps {
  /** Names the invite for screen readers where several are listed ("grupo Viagem pra Paraty"). */
  invite?: string;
  /** This invite's answer is on its way. */
  pending: boolean;
  /** Another invite is being answered. */
  disabled?: boolean;
  /** Fills the width, where the invite has the screen to itself. */
  wide?: boolean;
  onAccept: () => void;
  onDecline: () => void;
}

/** The one pair of answers to an invite: Recusar, then Aceitar. */
export function InviteAnswer({
  invite,
  pending,
  disabled = false,
  wide = false,
  onAccept,
  onDecline,
}: InviteAnswerProps) {
  const [tapped, setTapped] = useState<"accept" | "decline" | null>(null);
  const size = wide ? "flex-1 basis-32 text-base" : "px-3";

  return (
    <div className={cn("flex flex-wrap-reverse gap-2", !wide && "justify-end")}>
      <Button
        variant={wide ? "outline" : "ghost"}
        className={size}
        disabled={disabled || pending}
        pending={pending && tapped === "decline"}
        pendingLabel="Recusando…"
        aria-label={invite && `Recusar convite para ${invite}`}
        onClick={() => {
          haptics.tap();
          setTapped("decline");
          onDecline();
        }}
      >
        Recusar
      </Button>
      <Button
        className={size}
        disabled={disabled || pending}
        pending={pending && tapped === "accept"}
        pendingLabel="Aceitando…"
        aria-label={invite && `Aceitar convite para ${invite}`}
        onClick={() => {
          haptics.tap();
          setTapped("accept");
          onAccept();
        }}
      >
        Aceitar
      </Button>
    </div>
  );
}
