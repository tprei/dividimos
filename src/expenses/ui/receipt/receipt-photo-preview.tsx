"use client";

import { RotateCcw, ScanLine, X } from "lucide-react";
import { Button } from "@/shared/ui/button";

type ReceiptPhotoPreviewProps = {
  url: string;
  processing: boolean;
  onClear: () => void;
  onRetake: () => void;
  onProcess: () => void;
};

export function ReceiptPhotoPreview({ url, processing, onClear, onRetake, onProcess }: ReceiptPhotoPreviewProps) {
  return (
    <>
      <div className="relative overflow-hidden rounded-2xl border bg-muted">
        <img
          src={url}
          alt="Foto da nota fiscal"
          className="h-[min(48dvh,24rem)] w-full object-contain p-4"
        />
        <button
          type="button"
          onClick={onClear}
          disabled={processing}
          className="absolute right-2 top-2 flex size-11 items-center justify-center rounded-full bg-background text-foreground shadow disabled:opacity-50"
          aria-label="Remover foto"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid gap-3">
        <Button
          variant="outline"
          className="min-h-12 gap-2"
          onClick={onRetake}
          disabled={processing}
        >
          <RotateCcw className="h-4 w-4" />
          Trocar foto
        </Button>
        <Button
          className="min-h-14 gap-2 text-base"
          onClick={onProcess}
          pending={processing}
          pendingLabel="Processando…"
        >
          <ScanLine className="h-4 w-4" />
          Processar
        </Button>
      </div>
    </>
  );
}
