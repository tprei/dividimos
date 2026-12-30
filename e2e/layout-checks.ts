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

export function normalizeRoute(path: string): string {
  return path
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id")
    .replace(/\/\d{3,}(?=\/|$)/g, "/:id");
}

export function normalizeElementName(name: string): string {
  return name
    .replace(/R\$\s*\d[\d.]*(?:,\d{2})?/g, "R$ :money")
    .replace(/(?<=[\s(])[A-Z0-9]{3,6}(?=[\s).,"]|$)/g, ":token");
}

export function keyFor(violation: Pick<LayoutViolation, "rule" | "path" | "element">): string {
  return `${violation.rule}|${normalizeRoute(violation.path)}|${normalizeElementName(violation.element)}`;
}

export function dedupeViolations(violations: readonly LayoutViolation[]): LayoutViolation[] {
  const seen = new Set<string>();
  const unique: LayoutViolation[] = [];
  for (const violation of violations) {
    if (seen.has(keyFor(violation))) continue;
    seen.add(keyFor(violation));
    unique.push(violation);
  }
  return unique;
}

export function scanLayoutInPage(): RawLayoutHit[] {
  const touchTargetPx = 44;
  const editableFontPx = 16;
  const overflowSlackPx = 1;
  const overlapAreaPx2 = 16;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  // iOS zooms when a finger taps small text. Where nothing can touch the screen, the app uses a smaller size.
  const touchable = window.matchMedia("(any-pointer: coarse)").matches;
  const hits: RawLayoutHit[] = [];

  const scroller = document.scrollingElement;
  if (scroller && scroller.scrollWidth > scroller.clientWidth + overflowSlackPx) {
    hits.push({
      rule: "horizontal-overflow",
      element: "scrolling element",
      detail: `scrollWidth ${scroller.scrollWidth} > clientWidth ${scroller.clientWidth}`,
    });
  }

  const describe = (el: Element, textSource: Element = el): string => {
    const role = el.getAttribute("role") ?? el.tagName.toLowerCase();
    const label = el.getAttribute("aria-label") ?? (textSource as HTMLElement).innerText?.trim().slice(0, 30) ?? "";
    return label === "" ? role : `${role} "${label}"`;
  };

  // Screen-reader-only hooks (1x1 clips, the sr-only clip/clip-path pattern, aria-hidden trees) are not real targets.
  const visuallyHidden = (el: Element): boolean => {
    if (el.closest("[aria-hidden='true']")) return true;
    const style = getComputedStyle(el);
    if (style.clip.replace(/\s/g, "").startsWith("rect(0,0,0,0")) return true;
    if (style.clipPath.includes("inset(50")) return true;
    const rect = el.getBoundingClientRect();
    return rect.width <= 2 && rect.height <= 2;
  };

  // What a closed <details> hides still has a box.
  const folded = (el: Element): boolean => {
    for (let details = el.closest("details"); details; details = details.parentElement?.closest("details") ?? null) {
      if (!details.open && el.closest("summary")?.parentElement !== details) return true;
    }
    return false;
  };

  const visible = (el: Element): boolean => {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") return false;
    if (visuallyHidden(el) || folded(el)) return false;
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

  const cuts = (overflow: string): boolean => ["auto", "scroll", "hidden", "clip"].includes(overflow);
  const shownPart = (el: Element, rect: Rect): Rect => {
    let left = rect.x;
    let top = rect.y;
    let right = rect.x + rect.width;
    let bottom = rect.y + rect.height;
    let position = getComputedStyle(el).position;
    for (let parent = el.parentElement; parent && parent !== document.body && position !== "fixed"; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (position === "absolute" && style.position === "static") continue;
      position = style.position;
      const edge = parent.getBoundingClientRect();
      if (cuts(style.overflowX)) {
        left = Math.max(left, edge.x);
        right = Math.min(right, edge.x + edge.width);
      }
      if (cuts(style.overflowY)) {
        top = Math.max(top, edge.y);
        bottom = Math.min(bottom, edge.y + edge.height);
      }
    }
    return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  };

  interface Box {
    el: Element;
    element: string;
    rect: Rect;
    shown: Rect;
  }

  const pinned = (el: Element): boolean => ["fixed", "sticky"].includes(getComputedStyle(el).position);
  const pinnedWithin = (el: Element, ancestor: Element): boolean => {
    for (let node: Element | null = el; node && node !== ancestor; node = node.parentElement) {
      if (pinned(node)) return true;
    }
    return false;
  };

  // A list may pass under a bar as long as scrolling can bring each row out from under it.
  const scrollsClear = (row: Box, bar: Box): boolean => {
    let ahead = 0;
    let behind = 0;
    for (let node = row.el; node.parentElement && !pinned(node); node = node.parentElement) {
      const parent = node.parentElement;
      if (parent.contains(bar.el) && !pinnedWithin(bar.el, parent)) break;
      if (parent !== document.scrollingElement && !["auto", "scroll"].includes(getComputedStyle(parent).overflowY)) continue;
      ahead += parent.scrollHeight - parent.clientHeight - parent.scrollTop;
      behind += parent.scrollTop;
    }
    const up = row.rect.y + row.rect.height - bar.shown.y;
    const down = bar.shown.y + bar.shown.height - row.rect.y;
    return up <= ahead + overflowSlackPx || down <= behind + overflowSlackPx;
  };

  // An open dialog or popover covers the page on purpose.
  const surfaceOf = (el: Element): Element | null => el.closest("[role='dialog'], [role='alertdialog']");
  const coversByDesign = (a: Box, b: Box): boolean => surfaceOf(a.el) !== surfaceOf(b.el) || scrollsClear(a, b) || scrollsClear(b, a);

  const boxes: Box[] = [];
  const simpleHits: { index: number; el: Element }[] = [];
  const nonTextInputTypes = new Set(["range", "checkbox", "radio", "color", "file", "button", "submit", "reset", "image"]);
  const interactiveSelector = "button, a, input, select, textarea, [role='button'], [role='link'], [role='tab'], [role='radio'], [role='switch'], [role='checkbox'], [role='slider'], [role='textbox'], [role='option'], [role='menuitem']";
  for (const el of document.querySelectorAll(interactiveSelector)) {
    const toggle = el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio");
    const target = toggle ? el.closest("label") ?? el : el;
    if (!visible(target)) continue;
    const rect = target.getBoundingClientRect();
    const box: Rect = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    const name = describe(el, target);
    const tapRect = rect;

    if (tooSmall(tapRect.width, tapRect.height)) {
      simpleHits.push({ index: hits.length, el });
      hits.push({ rule: "touch-target", element: name, detail: `${Math.round(tapRect.width)}x${Math.round(tapRect.height)} px, mínimo ${touchTargetPx}` });
    }

    const tag = el.tagName;
    const textEntry = tag === "TEXTAREA" || (tag === "INPUT" && !nonTextInputTypes.has((el as HTMLInputElement).type));
    const editable = textEntry || (el as HTMLElement).isContentEditable || el.getAttribute("role") === "textbox";
    if (touchable && editable && smallFont(parseFloat(getComputedStyle(el).fontSize))) {
      simpleHits.push({ index: hits.length, el });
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
        simpleHits.push({ index: hits.length, el });
        hits.push({ rule: "clipped", element: name, detail: `caixa ${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}x${Math.round(box.height)} passa da tela ${vw}x${vh}` });
      }
    }

    const shown = shownPart(target, box);
    if (shown.width > 0 && shown.height > 0) boxes.push({ el: target, element: name, rect: box, shown });
  }

  // Two identical names on one screen are different controls; disambiguate by the nearest labeled landmark.
  const landmarkOf = (el: Element): string => {
    const anchor = el.closest("[role='dialog'], [role='region'], nav, header, main, aside");
    return anchor ? anchor.getAttribute("aria-label") ?? anchor.tagName.toLowerCase() : "";
  };
  const nameCounts = new Map<string, number>();
  for (const hit of hits) nameCounts.set(hit.element, (nameCounts.get(hit.element) ?? 0) + 1);
  const byIndex = new Map(simpleHits.map((entry) => [entry.index, entry.el]));
  for (const [index, hit] of hits.entries()) {
    if ((nameCounts.get(hit.element) ?? 0) < 2) continue;
    const el = byIndex.get(index);
    if (!el) continue;
    const where = landmarkOf(el);
    if (where) hit.element = `${hit.element} @${where}`;
  }

  let overlapHits = 0;
  for (let i = 0; i < boxes.length && overlapHits < 8; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i].rect;
      const b = boxes[j].rect;
      const aContainsB = a.x <= b.x && a.y <= b.y && a.x + a.width >= b.x + b.width && a.y + a.height >= b.y + b.height;
      const bContainsA = b.x <= a.x && b.y <= a.y && b.x + b.width >= a.x + a.width && b.y + b.height >= a.y + a.height;
      if (aContainsB || bContainsA) continue;
      if (overlaps(boxes[i].shown, boxes[j].shown) && !coversByDesign(boxes[i], boxes[j])) {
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
