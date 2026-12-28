import { useLayoutEffect, useRef } from "react";
import type { PickSentence } from "@/rooms/domain/board-header";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/cn";

interface BarSentenceProps {
  sentence: PickSentence;
  onUndo: (() => void) | null;
  className?: string;
}

function useFocusAfterLastUndo() {
  const words = useRef<HTMLParagraphElement>(null);
  const undone = useRef(false);
  useLayoutEffect(() => {
    if (!undone.current) return;
    undone.current = false;
    if (document.activeElement === document.body) words.current?.focus({ preventScroll: true });
  });
  return {
    words,
    rememberUndo: () => {
      undone.current = true;
    },
  };
}

export function BarSentence({ sentence, onUndo, className }: BarSentenceProps) {
  const { words, rememberUndo } = useFocusAfterLastUndo();
  return (
    <div className={cn("flex h-7 items-center justify-between gap-1", className)}>
      <p
        ref={words}
        role="status"
        tabIndex={-1}
        className="flex min-w-0 gap-x-1 text-sm whitespace-nowrap text-muted-foreground outline-none"
      >
        {sentence.before && <span>{sentence.before}</span>}
        <span className="min-w-0 truncate font-bold text-foreground">{sentence.people}</span>
        {sentence.after && <span>{sentence.after}</span>}
      </p>
      {onUndo && (
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            rememberUndo();
            onUndo();
          }}
          className="-my-2 -mr-2 px-2 text-sm motion-safe:animate-in motion-safe:duration-150 motion-safe:fade-in"
        >
          Desfazer
        </Button>
      )}
    </div>
  );
}
