"use client";

import { Camera, CameraOff, ImagePlus } from "lucide-react";
import { ReceiptCaptureArt } from "@/expenses/ui/receipt/receipt-capture-art";
import { Button } from "@/shared/ui/button";

type ReceiptCameraErrorProps = {
  message: string | null;
  onRetry: () => void;
  onGallery: () => void;
  onClose: () => void;
};

export function ReceiptCameraError({ message, onRetry, onGallery, onClose }: ReceiptCameraErrorProps) {
  return (
    <div className="mx-auto flex min-h-[calc(var(--app-viewport-height)-8rem)] w-full max-w-sm flex-col justify-center gap-6 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <div className="text-center">
        <ReceiptCaptureArt />
        <h2 className="mt-4 flex items-center justify-center gap-2 text-xl font-bold tracking-tight">
          <CameraOff className="size-5 text-muted-foreground" />
          Não deu pra usar a câmera
        </h2>
        <p role="alert" className="mx-auto mt-2 max-w-xs text-sm text-muted-foreground">
          {message}
        </p>
      </div>
      <div className="grid w-full gap-3">
        <Button type="button" className="min-h-14 gap-2 text-base" onClick={onRetry}>
          <Camera className="size-5" />
          Tentar novamente
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-h-12 gap-2"
          onClick={onGallery}
        >
          <ImagePlus className="h-4 w-4" />
          Galeria
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          Voltar
        </Button>
      </div>
    </div>
  );
}
