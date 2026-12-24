import { motion } from "framer-motion";
import { ChevronRight, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { IconButton } from "@/shared/ui/icon-button";
import { springs } from "@/shared/ui/animations";
import { TOUR_STEPS, type TourStep } from "./tour-steps";

interface TourTooltipProps {
  step: TourStep;
  currentStep: number;
  tooltipTop: string;
  reducedMotion: boolean | null;
  onNext: () => void;
  onSkip: () => void;
}

export function TourTooltip({ step, currentStep, tooltipTop, reducedMotion, onNext, onSkip }: TourTooltipProps) {
  return (
    <motion.div
      key={currentStep}
      initial={reducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={springs.snappy}
      className="absolute left-4 right-4 mx-auto max-h-[calc(var(--app-viewport-height,100dvh)-32px)] max-w-sm overflow-y-auto rounded-2xl border border-border bg-card p-4 shadow-2xl outline-none"
      style={{
        top: tooltipTop,
      }}
    >
      <div className="flex items-start justify-between">
        <div className="flex-1">
          <p id="tour-title" className="text-base font-bold">{step.title}</p>
          <p id="tour-description" className="mt-1 text-sm text-muted-foreground">
            {step.description}
          </p>
        </div>
        <IconButton
          onClick={onSkip}
          className="ml-2 shrink-0"
          aria-label="Pular tour"
        >
          <X className="h-4 w-4" />
        </IconButton>
      </div>
      <div className="mt-3 flex items-center justify-between">
        <div className="flex gap-1">
          {TOUR_STEPS.map((_, i) => (
            <div
              key={i}
              className={`h-1.5 rounded-full ${
                i === currentStep
                  ? "w-4 bg-primary"
                  : i < currentStep
                    ? "w-1.5 bg-primary/40"
                    : "w-1.5 bg-muted-foreground/20"
              }`}
            />
          ))}
        </div>
        <Button
          onClick={onNext}
          size="sm"
        >
          {currentStep === TOUR_STEPS.length - 1 ? (
            "Concluir"
          ) : (
            <>
              Próximo
              <ChevronRight className="h-3 w-3" />
            </>
          )}
        </Button>
      </div>
    </motion.div>
  );
}
