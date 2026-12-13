import type { Page } from "@playwright/test";

export interface RawLayoutHit {
  rule: string;
  element: string;
  detail: string;
}

export interface LayoutViolation {
  rule: string;
  path: string;
  element: string;
  detail: string;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const TOUCH_TARGET_PX = 44;
const EDITABLE_FONT_PX = 16;
const SHIFT_LIMIT = 0.1;
const OVERLAP_AREA_PX2 = 16;
const OVERFLOW_SLACK_PX = 1;

export function shiftNeedsImprovement(total: number): boolean {
  return total > SHIFT_LIMIT;
}

export function horizontalOverflow(scrollWidth: number, clientWidth: number): boolean {
  return scrollWidth > clientWidth + OVERFLOW_SLACK_PX;
}

export function isTouchTargetTooSmall(width: number, height: number): boolean {
  return width > 0 && height > 0 && (width < TOUCH_TARGET_PX || height < TOUCH_TARGET_PX);
}

export function isEditableFontTooSmall(px: number): boolean {
  return px > 0 && px < EDITABLE_FONT_PX;
}

export function isClipped(rect: Rect, vw: number, vh: number): boolean {
  const fullyOutside = rect.x >= vw || rect.y >= vh || rect.x + rect.width <= 0 || rect.y + rect.height <= 0;
  return !fullyOutside && (rect.x < -OVERFLOW_SLACK_PX || rect.y < -OVERFLOW_SLACK_PX || rect.x + rect.width > vw + OVERFLOW_SLACK_PX || rect.y + rect.height > vh + OVERFLOW_SLACK_PX);
}

export function boxesOverlap(a: Rect, b: Rect): boolean {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  const area = Math.max(0, right - left) * Math.max(0, bottom - top);
  return area > OVERLAP_AREA_PX2;
}

export function dedupeViolations(violations: readonly LayoutViolation[]): LayoutViolation[] {
  const seen = new Set<string>();
  const unique: LayoutViolation[] = [];
  for (const violation of violations) {
    const key = `${violation.rule}|${violation.path}|${violation.element}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(violation);
  }
  return unique;
}

const INTERACTIVE_SELECTOR = "button, a, input, select, textarea, [role='button'], [role='link'], [role='tab'], [role='radio'], [role='switch'], [role='checkbox'], [role='slider'], [role='textbox'], [role='option'], [role='menuitem']";

export function scanLayoutInPage(): RawLayoutHit[] {
  const touchTargetPx = 44;
  const editableFontPx = 16;
  const overflowSlackPx = 1;
  const overlapAreaPx2 = 16;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const hits: RawLayoutHit[] = [];

  const scroller = document.scrollingElement;
  if (scroller && scroller.scrollWidth > scroller.clientWidth + overflowSlackPx) {
    hits.push({
      rule: "horizontal-overflow",
      element: "scrolling element",
      detail: `scrollWidth ${scroller.scrollWidth} > clientWidth ${scroller.clientWidth}`,
    });
  }

  const describe = (el: Element): string => {
    const role = el.getAttribute("role") ?? el.tagName.toLowerCase();
    const label = el.getAttribute("aria-label") ?? (el as HTMLElement).innerText?.trim().slice(0, 30) ?? "";
    return label === "" ? role : `${role} "${label}"`;
  };

  const visible = (el: Element): boolean => {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  };

  const tooSmall = (width: number, height: number): boolean => width > 0 && height > 0 && (width < touchTargetPx || height < touchTargetPx);
  const smallFont = (px: number): boolean => px > 0 && px < editableFontPx;
  const clipped = (rect: Rect): boolean => {
    const fullyOutside = rect.x >= vw || rect.y >= vh || rect.x + rect.width <= 0 || rect.y + rect.height <= 0;
    return !fullyOutside && (rect.x < -overflowSlackPx || rect.y < -overflowSlackPx || rect.x + rect.width > vw + overflowSlackPx || rect.y + rect.height > vh + overflowSlackPx);
  };
  const overlaps = (a: Rect, b: Rect): boolean => {
    const area = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    return area > overlapAreaPx2;
  };

  const boxes: { element: string; rect: Rect }[] = [];
  const editableTags = new Set(["INPUT", "TEXTAREA"]);
  for (const el of document.querySelectorAll(INTERACTIVE_SELECTOR)) {
    if (!visible(el)) continue;
    const rect = el.getBoundingClientRect();
    const box: Rect = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    const name = describe(el);

    if (tooSmall(box.width, box.height)) {
      hits.push({ rule: "touch-target", element: name, detail: `${Math.round(box.width)}x${Math.round(box.height)} px, mínimo ${touchTargetPx}` });
    }

    const tag = el.tagName;
    const editable = editableTags.has(tag) || (el as HTMLElement).isContentEditable || el.getAttribute("role") === "textbox";
    if (editable && smallFont(parseFloat(getComputedStyle(el).fontSize))) {
      hits.push({ rule: "editable-font", element: name, detail: `fonte ${getComputedStyle(el).fontSize}, mínimo ${editableFontPx}px para não dar zoom no iOS` });
    }

    if (clipped(box)) {
      let hiddenAncestor = false;
      let parent = el.parentElement;
      while (parent) {
        const style = getComputedStyle(parent);
        const clips = style.overflowX === "hidden" || style.overflowX === "clip" || style.overflowY === "hidden" || style.overflowY === "clip";
        if (clips) {
          const ancestorRect = parent.getBoundingClientRect();
          const inside = box.x >= ancestorRect.x - overflowSlackPx && box.y >= ancestorRect.y - overflowSlackPx && box.x + box.width <= ancestorRect.x + ancestorRect.width + overflowSlackPx && box.y + box.height <= ancestorRect.y + ancestorRect.height + overflowSlackPx;
          if (!inside) {
            hiddenAncestor = true;
            break;
          }
        }
        parent = parent.parentElement;
      }
      if (!hiddenAncestor) {
        hits.push({ rule: "clipped", element: name, detail: `caixa ${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)} passa da tela ${vw}x${vh}` });
      }
    }

    boxes.push({ element: name, rect: box });
  }

  let overlapHits = 0;
  for (let i = 0; i < boxes.length && overlapHits < 8; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i].rect;
      const b = boxes[j].rect;
      const aContainsB = a.x <= b.x && a.y <= b.y && a.x + a.width >= b.x + b.width && a.y + a.height >= b.y + b.height;
      const bContainsA = b.x <= a.x && b.y <= a.y && b.x + b.width >= a.x + a.width && b.y + b.height >= a.y + a.height;
      if (aContainsB || bContainsA) continue;
      if (overlaps(a, b)) {
        hits.push({ rule: "overlapping", element: `${boxes[i].element} × ${boxes[j].element}`, detail: `áreas se sobrepõem em ${Math.round(a.x)},${Math.round(a.y)} e ${Math.round(b.x)},${Math.round(b.y)}` });
        overlapHits += 1;
        break;
      }
    }
  }

  return hits;
}

export async function collectLayoutFindings(page: Page): Promise<LayoutViolation[]> {
  const path = new URL(page.url()).pathname;
  const hits = await page.evaluate(scanLayoutInPage).catch(() => [] as RawLayoutHit[]);
  return hits.map((hit) => ({ rule: hit.rule, path, element: hit.element, detail: hit.detail }));
}

export async function readLayoutShifts(page: Page): Promise<LayoutViolation[]> {
  const byPath = await page.evaluate(layoutShiftByPath).catch(() => ({}));
  const findings: LayoutViolation[] = [];
  for (const [path, slot] of Object.entries(byPath)) {
    if (!shiftNeedsImprovement(slot.total)) continue;
    findings.push({
      rule: "layout-shift",
      path,
      element: slot.sources.slice(0, 3).join(", ") || "desconhecido",
      detail: `deslocamento acumulado ${slot.total.toFixed(3)} > ${SHIFT_LIMIT}`,
    });
  }
  return findings;
}

export function layoutShiftByPath(): Record<string, { total: number; sources: string[] }> {
  const holder = window as { __explorerShifts?: Record<string, { total: number; sources: string[] }> };
  return holder.__explorerShifts ?? {};
}

export function startLayoutShiftObserver(): void {
  const holder = window as { __explorerShifts?: Record<string, { total: number; sources: string[] }> };
  const shifts = (holder.__explorerShifts = holder.__explorerShifts ?? {});
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries() as unknown as Array<PerformanceEntry & { hadRecentInput: boolean; value: number; sources: Array<{ node: Node | null }> }>) {
      if (entry.hadRecentInput) continue;
      const slot = (shifts[location.pathname] = shifts[location.pathname] || { total: 0, sources: [] });
      slot.total += entry.value;
      for (const source of entry.sources.slice(0, 3)) {
        const node = source.node;
        const describe = node && node.nodeType === 1 ? (node as Element).tagName.toLowerCase() : "desconhecido";
        if (slot.sources.length < 6) slot.sources.push(describe);
      }
    }
  }).observe({ type: "layout-shift", buffered: true } as PerformanceObserverInit);
}
