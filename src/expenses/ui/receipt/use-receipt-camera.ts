"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  captureFrame,
  describeCameraError,
  openCameraStream,
  playStream,
  stopStreamTracks,
} from "@/shared/device/camera-stream";
import { haptics } from "@/shared/device/haptics";

type CameraStatus = "starting" | "ready" | "error";

const CAPTURE_ERROR_MESSAGE = "Não foi possível capturar a foto. Tente novamente.";
const PAUSED_ERROR_MESSAGE =
  "A câmera foi pausada. Toque em tentar novamente para voltar.";

/**
 * The live rear camera. Every exit (capture, stop, unmount, hidden tab, late
 * permission grant) releases the stream, and returning to the camera is always
 * an explicit retry.
 */
export function useReceiptCamera(onCapture: (file: File) => void) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  // Bumped on every teardown so a late-resolving stream knows its result is
  // no longer wanted and releases the camera immediately.
  const streamGenerationRef = useRef(0);
  const [status, setStatus] = useState<CameraStatus>("starting");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Mirror for the visibility listener, which must not resubscribe on
  // every status change.
  const statusRef = useRef<CameraStatus>(status);
  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  const stop = useCallback(() => {
    streamGenerationRef.current += 1;
    const stream = streamRef.current;
    streamRef.current = null;
    if (stream) stopStreamTracks(stream);
    const video = videoRef.current;
    if (video) video.srcObject = null;
  }, []);

  const fail = useCallback(
    (message: string) => {
      haptics.error();
      stop();
      setStatus("error");
      setErrorMessage(message);
    },
    [stop],
  );

  useEffect(() => {
    const generation = streamGenerationRef.current;
    void openCameraStream().then(
      (stream) => {
        if (generation !== streamGenerationRef.current) {
          // Resolved after a stop (unmount, hidden tab, retry): release it.
          stopStreamTracks(stream);
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) playStream(videoRef.current, stream);
      },
      (cause: unknown) => {
        if (generation !== streamGenerationRef.current) return;
        haptics.error();
        setStatus("error");
        setErrorMessage(describeCameraError(cause));
      },
    );
    return stop;
  }, [attempt, stop]);

  // Releasing the camera when the tab or app goes to the background keeps no
  // stream alive unnoticed; coming back is an explicit retry.
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "hidden") return;
      if (streamRef.current === null && statusRef.current !== "starting") return;
      fail(PAUSED_ERROR_MESSAGE);
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () =>
      document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [fail]);

  async function capture() {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;
    const photo = await captureFrame(video, "nota-fiscal.jpg");
    if (!photo) {
      fail(CAPTURE_ERROR_MESSAGE);
      return;
    }
    stop();
    onCapture(photo);
  }

  return {
    videoRef,
    status,
    errorMessage,
    stop,
    capture,
    /** Capture stays disabled until the stream delivers real dimensions. */
    markReady: () => {
      if (videoRef.current && videoRef.current.videoWidth > 0 && streamRef.current !== null) setStatus("ready");
    },
    retry: () => {
      setStatus("starting");
      setErrorMessage(null);
      setAttempt((current) => current + 1);
    },
  };
}
