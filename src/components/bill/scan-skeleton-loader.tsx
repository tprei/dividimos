"use client";

import { BrandMark } from "@/components/shared/brand-mark";
import { Miniature } from "@/components/shared/miniature";

export function ScanSkeletonLoader() {
  return (
    <div className="mx-auto flex min-h-[calc(var(--app-viewport-height)-8rem)] w-full max-w-sm flex-col items-center justify-center gap-6 pb-[max(1rem,env(safe-area-inset-bottom))]" role="status" aria-label="Lendo a nota">
      <Miniature kind="maquininha" className="[--size:12rem] compact:[--size:8rem]" />
      <h2 className="text-xl font-bold tracking-tight">Lendo a nota…</h2>
      <BrandMark state="working" className="size-8" />
    </div>
  );
}
