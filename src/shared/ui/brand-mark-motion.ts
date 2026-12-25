export type BrandMarkState = "logo" | "blinking" | "seed" | "dots" | "working" | "looking" | "done" | "even" | "offline";

type PassingPose = "flat" | "tilted" | "fallen";

const POSES_ON_THE_WAY: Partial<Record<BrandMarkState, readonly PassingPose[]>> = {
  even: ["flat"],
  offline: ["tilted", "fallen"],
};

const DIRECT_MS = 400;
const EXTRA_POSE_MS = 240;
const EASING = "cubic-bezier(0.5, 0, 0.2, 1.15)";

export function morphBrandMark(
  mark: SVGSVGElement,
  state: BrandMarkState,
  running: readonly Animation[],
): Animation[] {
  const parts = Array.from(mark.querySelectorAll<SVGElement>("[data-part]"));
  const readPose = () => parts.map((part) => getComputedStyle(part).transform);

  const poses = [readPose()];
  for (const animation of running) animation.cancel();

  const passing = POSES_ON_THE_WAY[state] ?? [];
  for (const pose of passing) {
    mark.dataset.state = pose;
    poses.push(readPose());
  }
  mark.dataset.state = state;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return [];
  poses.push(readPose());

  const duration = DIRECT_MS + passing.length * EXTRA_POSE_MS;
  return parts.flatMap((part, index) => {
    const transform = poses.map((pose) => pose[index]);
    if (transform.every((step) => step === transform[0])) return [];
    return [part.animate({ transform, easing: EASING }, { duration })];
  });
}
