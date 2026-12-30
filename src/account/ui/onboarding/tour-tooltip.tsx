import { motion, useReducedMotion } from "framer-motion";
import type { RefObject } from "react";
import { springs } from "@/shared/ui/animations";
import { Button } from "@/shared/ui/button";
import type { SpotlightRect } from "./tour-geometry";
import type { TourStep } from "./tour-steps";

interface TourTooltipProps {
  nextRef: RefObject<HTMLButtonElement | null>;
  step: TourStep;
  last: boolean;
  spotlight: SpotlightRect;
  onNext: () => void;
  onSkip: () => void;
}

export function TourTooltip({ nextRef, step, last, spotlight, onNext, onSkip }: TourTooltipProps) {
  const reducedMotion = useReducedMotion();
  const center = spotlight.left + spotlight.width / 2;
  const above = spotlight.top > window.innerHeight / 2;
  const edge = above
    ? { bottom: `calc(100% - ${spotlight.top}px + 1rem)` }
    : { top: `calc(${spotlight.top + spotlight.height}px + 1rem)` };
  const caretEdge = above
    ? { bottom: `calc(100% - ${spotlight.top}px + 0.625rem)` }
    : { top: `calc(${spotlight.top + spotlight.height}px + 0.625rem)` };

  return (
    <motion.div
      className="pointer-events-none absolute inset-0 [--tour-width:min(22rem,calc(100%-2rem))]"
      initial={reducedMotion ? false : { opacity: 0, y: above ? 8 : -8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={springs.snappy}
    >
      <span
        aria-hidden="true"
        className="absolute size-3 rotate-45 bg-card"
        style={{ left: `calc(${center}px - 0.375rem)`, ...caretEdge }}
      />
      <div
        className="pointer-events-auto absolute w-(--tour-width) rounded-2xl bg-card p-4 text-card-foreground"
        style={{
          left: `clamp(1rem, calc(${center}px - var(--tour-width) / 2), calc(100% - 1rem - var(--tour-width)))`,
          ...edge,
        }}
      >
        <div aria-live="polite">
          <h2 id="tour-title" className="text-base font-bold text-balance">
            {step.title}
          </h2>
          <p id="tour-description" className="mt-1 text-sm text-pretty text-muted-foreground">
            {step.description}
          </p>
        </div>
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          {!last && (
            <Button variant="ghost" onClick={onSkip}>
              Pular
            </Button>
          )}
          <Button ref={nextRef} onClick={onNext}>
            {last ? "Entendi" : "Próximo"}
          </Button>
        </div>
      </div>
    </motion.div>
  );
}
