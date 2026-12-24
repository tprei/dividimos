import { BORDER_RADIUS, type SpotlightRect } from "./tour-geometry";

export function TourMask({ spotlight, onNext }: { spotlight: SpotlightRect; onNext: () => void }) {
  return (
    <svg aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full">
      <defs>
        <mask id="tour-spotlight-mask">
          <rect x="0" y="0" width="100%" height="100%" fill="white" />
          <rect
            x={spotlight.left}
            y={spotlight.top}
            width={spotlight.width}
            height={spotlight.height}
            rx={BORDER_RADIUS}
            ry={BORDER_RADIUS}
            fill="black"
          />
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
