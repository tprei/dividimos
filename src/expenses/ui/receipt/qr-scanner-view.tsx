"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Camera } from "lucide-react";
import type QrScanner from "qr-scanner";
import { BrandMark } from "@/shared/ui/brand-mark";
import { OpenAppSettingsButton } from "@/shared/ui/open-app-settings-button";
import { Button } from "@/shared/ui/button";
import { popIn } from "@/shared/ui/animations";
import { opensAppSettings } from "@/shared/device/app-settings";
import { cn } from "@/shared/ui/cn";

const CAMERA_DENIED_MESSAGE = "Permissão de câmera negada. Habilite nas configurações do navegador.";
const IOS_CAMERA_DENIED_MESSAGE = "Permita o acesso à câmera nos Ajustes.";

export interface QrScannerViewProps {
  /** Called with the raw decoded string from any QR code */
  onDecode: (data: string) => void;
  /** Whether scanning is paused (e.g. while processing a result) */
  paused?: boolean;
  /**
   * Shrinks the camera to a one-line strip and releases it, e.g. while a code
   * is typed by hand, so the field stays above the keyboard.
   */
  collapsed?: boolean;
  /** Offered on the collapsed strip to bring the camera back. */
  onExpand?: () => void;
  /** Takes the height of the box around it instead of its own. */
  fill?: boolean;
}

const START_FAILED = "Não foi possível iniciar a câmera.";

// qr-scanner swallows getUserMedia's error and rejects with the string
// "Camera not found.", so a second request names the real cause.
async function cameraStartError(): Promise<string> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    stream.getTracks().forEach((track) => track.stop());
    return START_FAILED;
  } catch (probe) {
    if (probe instanceof DOMException && probe.name === "NotAllowedError") {
      return opensAppSettings() ? IOS_CAMERA_DENIED_MESSAGE : CAMERA_DENIED_MESSAGE;
    }
    if (probe instanceof DOMException && probe.name === "NotFoundError") {
      return "Nenhuma câmera encontrada neste dispositivo.";
    }
    return START_FAILED;
  }
}

/**
 * Live camera QR code scanner using the qr-scanner library.
 * Uses BarcodeDetector API on supported browsers (Chrome Android),
 * falls back to WASM-based decoding otherwise.
 */
export function QrScannerView({
  onDecode,
  paused = false,
  collapsed = false,
  onExpand,
  fill = false,
}: QrScannerViewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const scannerRef = useRef<QrScanner | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);
  const suspended = paused || collapsed;
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;
  const readyRef = useRef(false);

  // Stable callback ref to avoid re-creating scanner on every render
  const onDecodeRef = useRef(onDecode);
  onDecodeRef.current = onDecode;

  const handleDecode = useCallback((result: { data: string }) => {
    onDecodeRef.current(result.data);
  }, []);

  useEffect(() => {
    const videoEl = videoRef.current;
    // Ignore suspend/resume until start() settled: pausing mid-start races a
    // second _getCameraStream whose stream overwrites the first, leaking a
    // track that keeps the camera light on after destroy.
    readyRef.current = false;
    if (!videoEl) return;

    let destroyed = false;

    async function init(video: HTMLVideoElement) {
      try {
        // Dynamic import to avoid SSR issues with qr-scanner (uses Worker + DOM APIs)
        const QrScannerCtor = (await import("qr-scanner")).default;

        if (destroyed) return;

        const scanner = new QrScannerCtor(video, (result) => handleDecode(result), {
          preferredCamera: "environment",
          maxScansPerSecond: 5,
          highlightScanRegion: false,
          highlightCodeOutline: false,
          returnDetailedScanResult: true,
        });

        scannerRef.current = scanner;
        await scanner.start();

        if (destroyed) {
          scanner.destroy();
          return;
        }
        readyRef.current = true;
        // The camera may have been collapsed while permission was pending.
        if (suspendedRef.current) void scanner.pause(true);

        setStarting(false);
      } catch {
        if (destroyed) return;
        const message = await cameraStartError();
        if (destroyed) return;
        setStarting(false);
        setError(message);
      }
    }

    init(videoEl);

    return () => {
      destroyed = true;
      if (scannerRef.current) {
        scannerRef.current.destroy();
        scannerRef.current = null;
      }
    };
  }, [handleDecode]);

  useEffect(() => {
    if (!readyRef.current) return;
    const scanner = scannerRef.current;
    if (!scanner) return;

    // Collapsing releases the camera at once (no light left on behind the
    // keyboard); a result pause keeps it warm for the next scan.
    if (suspended) void scanner.pause(collapsed);
    else scanner.start().catch(() => setError(START_FAILED));
  }, [suspended, collapsed]);

  if (error) {
    return (
      <div
        className={cn(
          "flex items-center rounded-2xl border border-dashed border-destructive/30 bg-destructive/5 text-center",
          collapsed ? "gap-2 p-3 text-left" : "flex-col gap-3 p-8",
          fill && "h-full justify-center p-4",
        )}
      >
        <Camera className={cn("shrink-0 text-destructive-text", collapsed ? "size-4" : "size-8")} />
        <p role="alert" className="text-sm text-destructive-text">
          {error}
        </p>
        {error === IOS_CAMERA_DENIED_MESSAGE && !collapsed && <OpenAppSettingsButton />}
      </div>
    );
  }

  return (
    <div className={cn("relative overflow-hidden rounded-2xl border bg-muted", fill && "h-full")}>
      {starting && !collapsed && (
        <motion.div
          variants={popIn}
          initial="hidden"
          animate="visible"
          className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background/90"
        >
          <BrandMark state="working" className="size-10" />
          <p className="text-sm">Iniciando câmera…</p>
        </motion.div>
      )}
      <video
        ref={videoRef}
        className={cn(
          "w-full object-cover transition-[height,min-height] duration-300 ease-out motion-reduce:transition-none",
          collapsed ? "h-14 min-h-0" : "h-[min(60svh,24rem)] min-h-44",
          fill && "absolute inset-0 h-full min-h-0",
        )}
        playsInline
        muted
      />
      {!starting && !suspended && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div
            className={cn("rounded-xl border-2 border-primary/50", fill ? "aspect-square h-3/4 max-h-52" : "size-40")}
          />
        </div>
      )}
      {paused && !collapsed && (
        <div className="absolute inset-0 flex items-center justify-center bg-background/90">
          <p role="status" className="text-sm font-semibold">
            QR detectado
          </p>
        </div>
      )}
      {collapsed && (
        <div className="absolute inset-0 flex items-center gap-3 bg-card pr-2 pl-4">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary-text">
            <Camera className="size-4" aria-hidden="true" />
          </span>
          <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">Câmera pausada</p>
          {onExpand && (
            <Button type="button" variant="ghost" className="h-11 shrink-0 text-primary-text" onClick={onExpand}>
              Mostrar câmera
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
