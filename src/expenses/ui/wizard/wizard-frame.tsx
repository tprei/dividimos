"use client";

import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Button } from "@/shared/ui/button";
import { ScreenHeader } from "@/shared/ui/screen-header";

export interface WizardFrameProps {
  /** Null while the receipt is on screen, which brings its own header and spacing. */
  header: { title: string; onBack?: () => void; backDisabled?: boolean; onClose: () => void } | null;
  /** Names the question on screen. When it changes, the new one starts at the top, with focus. */
  question: string;
  children: ReactNode;
}

/** The screen every question of the bill is asked in. */
export function WizardFrame({ header, question, children }: WizardFrameProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const shownRef = useRef(question);

  useEffect(() => {
    if (shownRef.current === question) return;
    shownRef.current = question;
    const frame = frameRef.current;
    if (!frame) return;
    frame.scrollIntoView?.({ block: "start" });
    if (frame.contains(document.activeElement)) return;
    frame.querySelector<HTMLElement>("[data-question]")?.focus({ preventScroll: true });
  }, [question]);

  return (
    <div
      ref={frameRef}
      className="mx-auto w-full max-w-lg pb-[max(1.5rem,env(safe-area-inset-bottom))] md:max-w-2xl"
    >
      {header && (
        <ScreenHeader
          title={header.title}
          back={header.onBack !== undefined}
          onBack={header.onBack}
          backDisabled={header.backDisabled}
          action={
            <Button variant="ghost" size="icon" aria-label="Fechar" onClick={header.onClose}>
              <X className="size-5" />
            </Button>
          }
        />
      )}
      <div className={header ? "px-4 pt-3" : undefined}>{children}</div>
    </div>
  );
}
