type Tell = (shown: boolean) => void;

interface Watched {
  element: Element;
  margin: number;
  share: number;
  shown: boolean | null;
  tell: Tell;
}

interface WatchOptions {
  margin?: number;
  share?: number;
}

const CHECK_MS = 100;
const watched = new Set<Watched>();
let timer: number | null = null;

function isShown({ element, margin, share }: Watched): boolean {
  const { top, bottom } = element.getBoundingClientRect();
  const seen = Math.min(bottom, window.innerHeight + margin) - Math.max(top, -margin);
  return seen > share * (bottom - top);
}

function check(): void {
  timer = null;
  const changed = [...watched].filter((watch) => {
    const shown = isShown(watch);
    if (shown === watch.shown) return false;
    watch.shown = shown;
    return true;
  });
  for (const { shown, tell } of changed) tell(shown === true);
}

function checkSoon(): void {
  timer ??= window.setTimeout(check, CHECK_MS);
}

export function watchOnScreen(element: Element, { margin = 0, share = 0 }: WatchOptions, tell: Tell): () => void {
  const watch: Watched = { element, margin, share, shown: null, tell };
  if (watched.size === 0) {
    window.addEventListener("scroll", checkSoon, { passive: true });
    window.addEventListener("resize", checkSoon);
  }
  watched.add(watch);
  checkSoon();
  return () => {
    watched.delete(watch);
    if (watched.size > 0) return;
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    window.removeEventListener("scroll", checkSoon);
    window.removeEventListener("resize", checkSoon);
  };
}
