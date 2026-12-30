"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useEffect, useRef, type ChangeEvent, type ReactNode } from "react";
import type { ScanFailure } from "@/expenses/application/scan-receipt";
import { useAiConsent } from "@/expenses/ui/consent/use-ai-consent";
import { ReceiptCameraView } from "@/expenses/ui/receipt/receipt-camera-view";
import { ReceiptCaptureChoice } from "@/expenses/ui/receipt/receipt-capture-choice";
import { ReceiptPhotoCheck, ReceiptUnread } from "@/expenses/ui/receipt/receipt-photo-preview";
import { ReceiptScreen } from "@/expenses/ui/receipt/receipt-screen";
import { ScanSkeletonLoader } from "@/expenses/ui/receipt/scan-skeleton-loader";
import { IOS_CAMERA_DENIED_MESSAGE, useReceiptPhoto } from "@/expenses/ui/receipt/use-receipt-photo";
import { picksGalleryNatively } from "@/shared/device/camera";
import type { PhotoOnDevice } from "@/shared/device/use-shared-image";
import { fade, popIn } from "@/shared/ui/animations";
import { Button } from "@/shared/ui/button";
import { preloadMiniature } from "@/shared/ui/miniature";
import { OpenAppSettingsButton } from "@/shared/ui/open-app-settings-button";

export interface ReceiptScannerProps {
  /** A photo the person already has, so the camera waits until they ask for it. */
  startingPhoto?: PhotoOnDevice;
  reading: boolean;
  failure: ScanFailure | null;
  onProcess: (file: File) => void;
  onReset: () => void;
  onTypeItems: () => void;
  onBack: () => void;
}

export function ReceiptScanner({
  startingPhoto,
  reading,
  failure,
  onProcess,
  onReset,
  onTypeItems,
  onBack,
}: ReceiptScannerProps) {
  const { granted } = useAiConsent();
  const photo = useReceiptPhoto(granted, startingPhoto);
  const { captureError, file, preview } = photo;
  const reducedMotion = useReducedMotion();
  const galleryRef = useRef<HTMLInputElement>(null);
  useEffect(() => preloadMiniature("maquininha"), []);

  function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const selected = event.target.files?.[0];
    if (!selected) return;
    onReset();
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

  function process() {
    if (file) onProcess(file);
  }

  function replacePhoto() {
    onReset();
    photo.retake();
  }

  function goBack() {
    if (file !== null && file === startingPhoto?.file) {
      onBack();
    } else if (reading) {
      onReset();
    } else if (preview) {
      onReset();
      photo.clearPreview();
    } else {
      onBack();
    }
  }

  function currentStep(): { key: string; content: ReactNode } {
    if (photo.cameraOpen) {
      return {
        key: "camera",
        content: <ReceiptCameraView onCapture={photo.showFile} onGallery={openGallery} onClose={onBack} />,
      };
    }
    if (reading) return { key: "reading", content: <ScanSkeletonLoader /> };
    if (preview && failure) {
      return {
        key: "unread",
        content: (
          <ReceiptUnread
            url={preview}
            failure={failure}
            onRetry={process}
            onReplace={replacePhoto}
            onTypeItems={onTypeItems}
          />
        ),
      };
    }
    if (preview) {
      return {
        key: "photo",
        content: <ReceiptPhotoCheck url={preview} onProcess={process} onReplace={replacePhoto} />,
      };
    }
    if (photo.nativeCamera) return { key: "native-camera", content: null };
    return {
      key: "choice",
      content: (
        <ReceiptCaptureChoice
          onCamera={photo.startCamera}
          onGallery={picksGalleryNatively() ? photo.pickFromNativeGallery : openGallery}
        />
      ),
    };
  }

  if (!granted) {
    return (
      <ReceiptScreen onBack={onBack}>
        <div className="space-y-4">
          <p className="text-sm leading-relaxed">Permita o uso de IA antes de escanear uma nota.</p>
          <Button variant="outline" className="w-full" onClick={onBack}>
            Voltar e preencher manualmente
          </Button>
        </div>
      </ReceiptScreen>
    );
  }

  const { key, content } = currentStep();
  return (
    <ReceiptScreen onBack={goBack}>
      {captureError !== null && (
        <div className="mb-4 space-y-3">
          <p role="alert" className="rounded-2xl bg-destructive/10 p-4 text-sm text-destructive-text">
            {captureError}
          </p>
          {captureError === IOS_CAMERA_DENIED_MESSAGE && <OpenAppSettingsButton />}
        </div>
      )}
      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        onChange={handleFile}
        className="hidden"
        aria-hidden="true"
      />
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={key} variants={reducedMotion ? fade : popIn} initial="hidden" animate="visible" exit="exit">
          {content}
        </motion.div>
      </AnimatePresence>
    </ReceiptScreen>
  );
}
