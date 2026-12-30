import { useEffect, useRef, useState } from "react";
import { cn } from "@/shared/ui/cn";
import type { PreviewWidth } from "./catalog-controls";

const MIN_HEIGHT = 128;
const MAX_HEIGHT = 844;

function observePreview(frame: HTMLIFrameElement, document: Document, onHeight: (height: number) => void) {
  const range = document.createRange();
  let main: HTMLElement | null = null;
  let animation = 0;

  function queueMeasurement() {
    if (animation) return;
    animation = window.requestAnimationFrame(() => {
      animation = 0;
      if (!main) return;
      const bounds = main.getBoundingClientRect();
      const paddingBottom = parseFloat(window.getComputedStyle(main).paddingBottom);
      range.selectNodeContents(main);
      const contentHeight = range.getBoundingClientRect().bottom - bounds.top + main.scrollTop + paddingBottom;
      const overflowHeight = main.scrollHeight > main.clientHeight ? main.scrollHeight : 0;
      const inset = frame.clientHeight - main.clientHeight;
      onHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.ceil(Math.max(contentHeight, overflowHeight) + inset))));
    });
  }

  const resize = new ResizeObserver(queueMeasurement);
  function observeContents() {
    main = document.querySelector<HTMLElement>("[data-example-ready]");
    resize.disconnect();
    if (!main) return;
    resize.observe(main);
    for (const child of main.children) resize.observe(child);
    queueMeasurement();
  }

  const contents = new MutationObserver(observeContents);
  contents.observe(document, {
    attributes: true,
    attributeFilter: ["data-example-ready"],
    childList: true,
    characterData: true,
    subtree: true,
  });
  const theme = new MutationObserver(queueMeasurement);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  document.fonts.addEventListener("loadingdone", queueMeasurement);
  observeContents();

  return () => {
    window.cancelAnimationFrame(animation);
    resize.disconnect();
    contents.disconnect();
    theme.disconnect();
    document.fonts.removeEventListener("loadingdone", queueMeasurement);
  };
}

interface CatalogPreviewProps {
  source: string;
  title: string;
  width: PreviewWidth;
  screen: boolean;
}

export function CatalogPreview({ source, title, width, screen }: CatalogPreviewProps) {
  const iframe = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(MIN_HEIGHT);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    const frame = iframe.current;
    if (!frame) return;
    let disconnect: (() => void) | undefined;
    const connect = () => {
      disconnect?.();
      const document = frame.contentDocument;
      setUnavailable(document === null);
      if (document?.documentElement && !screen) disconnect = observePreview(frame, document, setHeight);
    };
    frame.addEventListener("load", connect);
    const initial = window.requestAnimationFrame(connect);
    return () => {
      window.cancelAnimationFrame(initial);
      frame.removeEventListener("load", connect);
      disconnect?.();
    };
  }, [source, screen]);

  return (
    <div className="overflow-x-auto overscroll-x-contain rounded-lg bg-muted">
      <div className="flex w-max min-w-full justify-center p-3">
        {unavailable && (
          <p role="status" className="p-4 text-sm text-muted-foreground">
            Preview unavailable
          </p>
        )}
        <iframe
          ref={iframe}
          src={source}
          title={title}
          className={cn(
            "box-content shrink-0 rounded-md border border-border bg-background",
            unavailable ? "hidden" : "block",
          )}
          style={{ width, height: screen ? MAX_HEIGHT : height }}
        />
      </div>
    </div>
  );
}
