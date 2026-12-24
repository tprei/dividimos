export const VIEWBOX = 320;
const CENTER = VIEWBOX / 2;
const ORBIT_RADIUS = 108;
export const NODE_RADIUS = 22;
// The graph renders at ~0.78 scale on a 320px phone; 60 units stay above 44px there.
export const TARGET_SIZE = 60;

export function getNodePosition(index: number, total: number): { x: number; y: number } {
  const angle = (2 * Math.PI * index) / total - Math.PI / 2;
  return {
    x: CENTER + ORBIT_RADIUS * Math.cos(angle),
    y: CENTER + ORBIT_RADIUS * Math.sin(angle),
  };
}

export function getCurvedPath(
  from: { x: number; y: number },
  to: { x: number; y: number },
): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.sqrt(dx * dx + dy * dy);

  const nx = -dy / len;
  const ny = dx / len;

  const curvature = len * 0.25;
  const cpx = (from.x + to.x) / 2 + nx * curvature;
  const cpy = (from.y + to.y) / 2 + ny * curvature;

  const startOffX = (dx / len) * NODE_RADIUS;
  const startOffY = (dy / len) * NODE_RADIUS;
  const endOffX = (dx / len) * NODE_RADIUS;
  const endOffY = (dy / len) * NODE_RADIUS;

  const sx = from.x + startOffX;
  const sy = from.y + startOffY;
  const ex = to.x - endOffX;
  const ey = to.y - endOffY;

  return `M ${sx} ${sy} Q ${cpx} ${cpy} ${ex} ${ey}`;
}

export function getLabelPosition(
  from: { x: number; y: number },
  to: { x: number; y: number },
  hasReverse: boolean,
): { x: number; y: number } {
  const t = hasReverse ? 0.3 : 0.5;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.sqrt(dx * dx + dy * dy);
  const nx = -dy / len;
  const ny = dx / len;
  const curvature = len * 0.25;
  const cpx = (from.x + to.x) / 2 + nx * curvature;
  const cpy = (from.y + to.y) / 2 + ny * curvature;
  const mt = 1 - t;
  return {
    x: mt * mt * from.x + 2 * mt * t * cpx + t * t * to.x,
    y: mt * mt * from.y + 2 * mt * t * cpy + t * t * to.y,
  };
}
