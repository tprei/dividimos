import { BORDER_RADIUS, type SpotlightRect } from "./tour-geometry";

interface TourMaskProps {
  spotlight: SpotlightRect | null;
  showCelebration: boolean;
  onNext: () => void;
}

export function TourMask({ spotlight, showCelebration, onNext }: TourMaskProps) {
  if (showCelebration) {
    return <div className="absolute inset-0 bg-spotlight-scrim" />;
  }
  return (
    <svg className="absolute inset-0 h-full w-full pointer-events-none">
      <defs>
        <mask id="tour-spotlight-mask">
          <rect x="0" y="0" width="100%" height="100%" fill="white" />
          {spotlight && (
            <rect
              x={spotlight.left}
              y={spotlight.top}
              width={spotlight.width}
              height={spotlight.height}
              rx={BORDER_RADIUS}
              ry={BORDER_RADIUS}
              fill="black"
            />
          )}
        </mask>
      </defs>
      <rect
        x="0"
        y="0"
        width="100%"
        height="100%"
        fill="var(--spotlight-scrim)"
        mask="url(#tour-spotlight-mask)"
        className="pointer-events-auto"
        onClick={onNext}
      />
    </svg>
  );
}
