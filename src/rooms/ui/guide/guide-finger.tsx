import type { Ref } from "react";

export function GuideFinger({ ref }: { ref: Ref<HTMLSpanElement> }) {
  return (
    <span
      ref={ref}
      className="group/finger pointer-events-none absolute top-0 left-0 z-40 translate-x-1/2 translate-y-96 opacity-0 transition-[translate,opacity] duration-350 ease-in-out data-dragging:duration-0 data-shown:opacity-100 motion-reduce:transition-none"
    >
      <span className="absolute -top-5 -left-5 size-10 scale-50 rounded-full bg-primary/40 opacity-0 transition-[scale,opacity] duration-200 group-data-down/finger:scale-100 group-data-down/finger:opacity-100 motion-reduce:hidden" />
      <svg
        viewBox="0 0 24 26"
        className="absolute -top-1 -left-4 size-12 origin-[33%_8%] -rotate-12 fill-background stroke-foreground transition-[scale] duration-150 group-data-down/finger:scale-90 motion-reduce:transition-none dark:fill-foreground dark:stroke-background"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M6 14.7V4a2 2 0 0 1 4 0v5a2 2 0 0 1 4 0v1a2 2 0 0 1 4 0v1a2 2 0 0 1 4 0v4a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82Z" />
        <path d="M10 9v3.5M14 10v2.5M18 11v1.5" fill="none" />
      </svg>
    </span>
  );
}
