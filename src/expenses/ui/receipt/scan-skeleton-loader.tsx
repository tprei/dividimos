"use client";

import { ReceiptStep } from "@/expenses/ui/receipt/receipt-screen";
import { BrandMark } from "@/shared/ui/brand-mark";
import { Miniature } from "@/shared/ui/miniature";

export function ScanSkeletonLoader() {
  return (
    <ReceiptStep role="status" aria-label="Lendo a nota" className="items-center">
      <Miniature kind="maquininha" className="[--size:12rem] compact:[--size:8rem]" />
      <h2 className="text-xl font-bold tracking-tight">Lendo a nota…</h2>
      <BrandMark state="working" className="size-8" />
    </ReceiptStep>
  );
}
