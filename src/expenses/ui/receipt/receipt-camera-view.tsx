"use client";

import { Camera, ImagePlus } from "lucide-react";
import { ReceiptCameraError } from "@/expenses/ui/receipt/receipt-camera-error";
import { ReceiptCaptureArt } from "@/expenses/ui/receipt/receipt-capture-art";
import { useReceiptCamera } from "@/expenses/ui/receipt/use-receipt-camera";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/shared/ui/dialog";
import { BrandMark } from "@/shared/ui/brand-mark";

export interface ReceiptCameraViewProps {
  /** Called with the captured JPEG when the user taps the shutter. */
  onCapture: (file: File) => void;
  /** Called when the user picks the gallery; must run inside the click gesture. */
  onGallery: () => void;
  /** Called when the user closes the camera without capturing. */
  onClose: () => void;
}

export function ReceiptCameraView({ onCapture, onGallery, onClose }: ReceiptCameraViewProps) {
  const camera = useReceiptCamera(onCapture);
  const { status, videoRef } = camera;

  const handleGallery = () => {
    camera.stop();
    onGallery();
  };
  const handleClose = () => {
    camera.stop();
    onClose();
  };

  if (status === "error") {
    return <ReceiptCameraError message={camera.errorMessage} onRetry={camera.retry} onGallery={handleGallery} />;
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="left-0 top-(--app-viewport-top) flex h-(--app-viewport-height) max-h-none w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-0 bg-background p-0 sm:max-w-none"
      >
        <div className="flex items-center justify-between gap-3 px-4 pb-3 pt-[max(1rem,env(safe-area-inset-top))]">
          <DialogTitle className="text-base font-bold">Escanear nota</DialogTitle>
          <Button variant="ghost" onClick={handleClose}>
            Fechar
          </Button>
        </div>
        <div className="relative min-h-0 flex-1 overflow-hidden bg-muted">
          <video
            ref={videoRef}
            className="absolute inset-0 h-full w-full object-cover"
            autoPlay
            playsInline
            muted
            onLoadedMetadata={camera.markReady}
            data-testid="receipt-camera-video"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-[12%] inset-y-[8%] rounded-2xl border-2 border-primary"
          >
            <span className="absolute -left-0.5 -top-0.5 size-10 rounded-tl-2xl border-l-4 border-t-4 border-primary" />
            <span className="absolute -right-0.5 -top-0.5 size-10 rounded-tr-2xl border-r-4 border-t-4 border-primary" />
            <span className="absolute -bottom-0.5 -left-0.5 size-10 rounded-bl-2xl border-b-4 border-l-4 border-primary" />
            <span className="absolute -bottom-0.5 -right-0.5 size-10 rounded-br-2xl border-b-4 border-r-4 border-primary" />
          </div>
          {status === "starting" && (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-background/95"
              role="status"
            >
              <div className="w-full max-w-xs compact:hidden">
                <ReceiptCaptureArt reading />
              </div>
              <BrandMark state="working" className="hidden size-8 compact:block" />
              <p className="text-base font-semibold">Iniciando câmera…</p>
            </div>
          )}
        </div>
        <p className="pt-4 text-center text-sm text-muted-foreground">Nota inteira no quadro</p>
        <div className="grid grid-cols-3 items-center gap-3 px-4 pt-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          <Button variant="ghost" className="min-h-14 flex-col gap-1 py-2" onClick={handleGallery}>
            <ImagePlus className="size-5" />
            Galeria
          </Button>
          <Button
            onClick={() => void camera.capture()}
            disabled={status !== "ready"}
            aria-label="Capturar foto"
            className="mx-auto size-16 rounded-full ring-2 ring-primary ring-offset-4 ring-offset-background"
          >
            <Camera className="size-7" />
          </Button>
          <div aria-hidden="true" />
        </div>
      </DialogContent>
    </Dialog>
  );
}
