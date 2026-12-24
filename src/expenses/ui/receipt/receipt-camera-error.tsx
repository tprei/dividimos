"use client";

import { Camera, CameraOff, ImagePlus } from "lucide-react";
import { ReceiptCaptureArt } from "@/expenses/ui/receipt/receipt-capture-art";
import { ReceiptStep } from "@/expenses/ui/receipt/receipt-screen";
import { Button } from "@/shared/ui/button";

type ReceiptCameraErrorProps = {
  message: string | null;
  onRetry: () => void;
  onGallery: () => void;
};

export function ReceiptCameraError({ message, onRetry, onGallery }: ReceiptCameraErrorProps) {
  return (
    <ReceiptStep>
      <div className="text-center">
        <ReceiptCaptureArt />
        <h2 className="mt-4 flex items-center justify-center gap-2 text-xl font-bold tracking-tight">
          <CameraOff aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
          Não deu pra usar a câmera
        </h2>
        <p role="alert" className="mx-auto mt-2 max-w-xs text-sm text-balance text-muted-foreground">
          {message}
        </p>
      </div>
      <div className="grid gap-3">
        <Button type="button" className="h-12 text-base" onClick={onRetry}>
          <Camera aria-hidden="true" />
          Tentar novamente
        </Button>
        <Button type="button" variant="outline" className="h-12 text-base" onClick={onGallery}>
          <ImagePlus aria-hidden="true" />
          Galeria
        </Button>
      </div>
    </ReceiptStep>
  );
}
