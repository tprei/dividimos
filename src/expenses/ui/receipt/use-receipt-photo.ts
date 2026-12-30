"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { opensAppSettings } from "@/shared/device/app-settings";
import {
  isNativeCameraAvailable,
  pickNativeGalleryPhoto,
  takeNativePhoto,
  type PhotoOutcome,
} from "@/shared/device/camera";
import { haptics } from "@/shared/device/haptics";
import type { PhotoOnDevice } from "@/shared/device/use-shared-image";

const CAMERA_DENIED_MESSAGE = "Permita o acesso à câmera nas configurações do aparelho.";
export const IOS_CAMERA_DENIED_MESSAGE = "Permita o acesso à câmera nos Ajustes.";

function cameraDeniedMessage(): string {
  return opensAppSettings() ? IOS_CAMERA_DENIED_MESSAGE : CAMERA_DENIED_MESSAGE;
}

/** The photo of the receipt: the one it starts with, or one from the live camera, the phone's own camera or the gallery. */
export function useReceiptPhoto(granted: boolean, startingPhoto?: PhotoOnDevice) {
  const isNative = isNativeCameraAvailable();
  const startingUrl = startingPhoto?.url;
  const [preview, setPreview] = useState<string | null>(startingUrl ?? null);
  const [file, setFile] = useState<File | null>(startingPhoto?.file ?? null);
  const [captureError, setCaptureError] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(!isNative && startingPhoto === undefined);
  const [nativeCamera, setNativeCamera] = useState(isNative && startingPhoto === undefined);
  /**
   * The one in-flight native camera promise for the current entry intent. A
   * StrictMode effect replay attaches a fresh handler to this same promise
   * instead of launching a second camera or dropping the result; a retake
   * replaces it with a new intent.
   */
  const nativeIntentRef = useRef<Promise<PhotoOutcome> | null>(null);

  // Mirror for revoking the preview URL on unmount. StrictMode double-runs
  // mount cleanups while state survives, so the cleanup reads the mirror
  // (null at mount) instead of revoking a URL the state still references.
  // The starting photo's URL belongs to who opened the scanner.
  const previewRef = useRef(preview);
  useEffect(() => {
    previewRef.current = preview;
  }, [preview]);
  useEffect(() => {
    return () => {
      if (previewRef.current && previewRef.current !== startingUrl) URL.revokeObjectURL(previewRef.current);
    };
  }, [startingUrl]);

  const showFile = useCallback(
    (next: File) => {
      if (!granted) return;
      haptics.success();
      setFile(next);
      setCaptureError(null);
      // A photo exists now, so the live camera has nothing left to do; leaving
      // it mounted would keep it stacked over the preview and Processar.
      setCameraOpen(false);
      const url = URL.createObjectURL(next);
      setPreview((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
    },
    [granted],
  );

  const clearPreview = useCallback(() => {
    setFile(null);
    setPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, []);

  const applyNativeOutcome = useCallback(
    (outcome: PhotoOutcome) => {
      if (outcome.kind === "captured") {
        showFile(outcome.file);
        return;
      }

      // Backing out of the native camera lands on the choice screen below,
      // where the user can retry the camera or pick from the gallery.
      if (outcome.kind === "cancelled") {
        setCaptureError(null);
        return;
      }
      haptics.error();
      setCaptureError(outcome.kind === "permission_denied" ? cameraDeniedMessage() : outcome.message);
    },
    [showFile],
  );

  // Native camera entry: launch exactly one capture per intent, deliver the
  // outcome exactly once, and ignore handlers from StrictMode replays
  // (cleaned up) or superseded intents.
  useEffect(() => {
    if (!nativeCamera || !granted) return;
    if (nativeIntentRef.current === null) {
      nativeIntentRef.current = takeNativePhoto();
    }
    const intent = nativeIntentRef.current;
    let active = true;
    void intent.then(
      (outcome) => {
        if (!active || nativeIntentRef.current !== intent) return;
        nativeIntentRef.current = null;
        setNativeCamera(false);
        applyNativeOutcome(outcome);
      },
      () => {
        if (!active || nativeIntentRef.current !== intent) return;
        nativeIntentRef.current = null;
        setNativeCamera(false);
        setCaptureError("Não foi possível abrir a câmera.");
      },
    );
    return () => {
      active = false;
    };
  }, [nativeCamera, granted, applyNativeOutcome]);

  function startCamera() {
    if (!granted) return;
    setCaptureError(null);
    if (isNative) setNativeCamera(true);
    else setCameraOpen(true);
  }

  function pickFromNativeGallery() {
    if (!granted) return;
    void pickNativeGalleryPhoto().then(
      (outcome) => {
        if (outcome.kind === "captured") {
          showFile(outcome.file);
          return;
        }
        if (outcome.kind === "cancelled") return;
        setCaptureError(
          outcome.kind === "permission_denied"
            ? "Permita o acesso às fotos nas configurações do aparelho."
            : outcome.message,
        );
      },
      () => setCaptureError("Não foi possível abrir a galeria."),
    );
  }

  return {
    preview,
    file,
    captureError,
    cameraOpen,
    nativeCamera,
    showFile,
    clearPreview,
    startCamera,
    closeCamera: () => setCameraOpen(false),
    pickFromNativeGallery,
    retake: () => {
      clearPreview();
      startCamera();
    },
  };
}
