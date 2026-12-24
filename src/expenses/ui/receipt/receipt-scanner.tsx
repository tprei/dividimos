"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef, type ChangeEvent } from "react";
import { useAiConsent } from "@/expenses/ui/consent/use-ai-consent";
import { ReceiptCameraView } from "@/expenses/ui/receipt/receipt-camera-view";
import { ReceiptCaptureChoice } from "@/expenses/ui/receipt/receipt-capture-choice";
import { ReceiptPhotoPreview } from "@/expenses/ui/receipt/receipt-photo-preview";
import { IOS_CAMERA_DENIED_MESSAGE, useReceiptPhoto } from "@/expenses/ui/receipt/use-receipt-photo";
import { picksGalleryNatively } from "@/shared/device/camera";
import { fade, popIn } from "@/shared/ui/animations";
import { Button } from "@/shared/ui/button";
import { preloadMiniature } from "@/shared/ui/miniature";
import { OpenAppSettingsButton } from "@/shared/ui/open-app-settings-button";

export interface ReceiptScannerProps {
  /** Called with the captured/selected image file when user taps "Processar" */
  onProcess: (file: File) => void;
  /** Called when user wants to go back to type selection */
  onBack: () => void;
  /** Whether processing is in progress */
  processing?: boolean;
}

export function ReceiptScanner({
  onProcess,
  onBack,
  processing = false,
}: ReceiptScannerProps) {
  const { granted } = useAiConsent();
  const photo = useReceiptPhoto(granted);
  const { captureError, preview } = photo;
  const reducedMotion = useReducedMotion();
  const entrance = reducedMotion ? fade : popIn;
  const galleryRef = useRef<HTMLInputElement>(null);
  useEffect(() => preloadMiniature("maquininha"), []);

  function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    if (!selected) return;
    photo.showFile(selected);
    // Reset the input so the same file can be re-selected
    event.target.value = "";
  }

  // The gallery must open inside the user gesture, so the camera stops and
  // the hidden input is clicked synchronously in the same event.
  function openGallery() {
    photo.closeCamera();
    galleryRef.current?.click();
  }

  if (!granted) {
    return (
      <div className="space-y-4">
        <p className="text-sm leading-relaxed">
          Permita o uso de IA antes de escanear uma nota.
        </p>
        <Button variant="outline" className="w-full" onClick={onBack}>
          Voltar e preencher manualmente
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {captureError !== null && (
        <div role="alert" className="rounded-2xl bg-destructive/10 p-4 text-sm text-destructive-text">
          {captureError}
        </div>
      )}
      {captureError === IOS_CAMERA_DENIED_MESSAGE && <OpenAppSettingsButton />}

      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        onChange={handleFile}
        className="hidden"
        aria-hidden="true"
      />
      <AnimatePresence mode="wait">
        {photo.cameraOpen ? (
          <motion.div
            key="camera"
            variants={entrance} initial="hidden" animate="visible" exit="exit"
          >
            <ReceiptCameraView
              onCapture={photo.showFile}
              onGallery={openGallery}
              onClose={onBack}
            />
          </motion.div>
        ) : preview ? (
          <motion.div
            key="preview"
            variants={entrance} initial="hidden" animate="visible" exit="exit"
            className="mx-auto flex min-h-[calc(var(--app-viewport-height)-8rem)] max-w-sm flex-col justify-center gap-6 pb-[max(1rem,env(safe-area-inset-bottom))]"
          >
            <ReceiptPhotoPreview
              url={preview}
              processing={processing}
              onClear={photo.clearPreview}
              onRetake={photo.retake}
              onProcess={() => { if (photo.file) onProcess(photo.file); }}
            />
          </motion.div>
        ) : photo.nativeCamera ? null : (
          <motion.div
            key="fallback"
            variants={entrance} initial="hidden" animate="visible" exit="exit"
            className="mx-auto flex min-h-[calc(var(--app-viewport-height)-8rem)] w-full max-w-sm flex-col justify-center gap-8 pb-[max(1rem,env(safe-area-inset-bottom))] compact:gap-4"
          >
            <ReceiptCaptureChoice
              onCamera={photo.startCamera}
              onGallery={picksGalleryNatively() ? photo.pickFromNativeGallery : openGallery}
              onBack={onBack}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
