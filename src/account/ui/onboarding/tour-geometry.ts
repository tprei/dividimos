export interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const PADDING = 8;
export const BORDER_RADIUS = 16;

export function targetRect(selector: string): SpotlightRect | null {
  const rect = document.querySelector(selector)?.getBoundingClientRect();
  if (!rect) return null;
  return {
    top: rect.top - PADDING,
    left: rect.left - PADDING,
    width: rect.width + PADDING * 2,
    height: rect.height + PADDING * 2,
  };
}
